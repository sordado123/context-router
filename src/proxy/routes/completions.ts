import { Hono } from 'hono';
import { stream } from 'hono/streaming';
import { env } from '../../config/env';
import { logger } from '../../observability/logger';
import { chatCompletionRequestSchema } from '../../types/openai';
import type { RouterVariables } from '../../types/context';
import { getEmbedding } from '../../lib/embeddings/voyage';
import { searchMemories } from '../../memory/search';
import { injectMemories, injectColdStartNotice, injectBootstrapInstruction } from '../../context/injection';
import { calculateDynamicBudget } from '../../context/token-counter';
import { sanitizeForUpstream } from '../utils/sanitize-request';
import { enqueueIngestion, type IngestionJobData } from '../../workers/inline-worker';

const MAX_RESPONSE_BYTES = 100 * 1024; // 100KB cap

const completions = new Hono<{ Variables: RouterVariables }>();

completions.post('/v1/chat/completions', async (c) => {
    const startTime = c.get('startTime') ?? Date.now();
    let mode = c.get('mode') ?? 'passthrough';
    let projectId = c.get('projectId') ?? 'default';
    const clientId = c.get('clientId') ?? 'api';
    let memoriesInjected = 0;

    const body = c.get('cachedBody');
    if (body === null || body === undefined) {
        return c.json(
            { error: { message: 'Invalid or missing JSON body', type: 'invalid_request_error' } },
            400
        );
    }

    const validation = chatCompletionRequestSchema.safeParse(body);
    if (!validation.success) {
        const errors = validation.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
        return c.json(
            { error: { message: `Invalid request: ${errors}`, type: 'invalid_request_error' } },
            400
        );
    }

    const payload = validation.data;
    let modifiedMessages = payload.messages;

    const lastUserMsg = [...payload.messages].reverse().find((m) => m.role === 'user');
    const queryContent = typeof lastUserMsg?.content === 'string' ? lastUserMsg.content : '';

    const provider = detectProvider(validation.data.model);

    if (mode === 'active' && queryContent) {
        try {
            // CE connects directly to Voyage synchronously for single-player setups limit
            const embedding = await getEmbedding(queryContent);

            if (embedding) {
                const tokenBudget = calculateDynamicBudget(queryContent, payload.model);

                const result = await searchMemories(embedding, {
                    projectId,
                    clientId,
                    model: payload.model,
                    queryText: queryContent,
                    tokenBudget,
                });

                if (result.isColdStart) {
                    mode = 'passthrough';
                    modifiedMessages = injectColdStartNotice(
                        payload.messages as Array<{ role: string; content?: string | null }>
                    ) as typeof payload.messages;
                } else if (result.memories.length > 0) {
                    modifiedMessages = injectMemories(
                        payload.messages as Array<{ role: string; content?: string | null }>,
                        result.memories
                    ) as typeof payload.messages;
                    memoriesInjected = result.memories.length;
                }
            } else {
                mode = 'passthrough';
                logger.info('proxy', 'embedding_failed', { project_id: projectId });
            }
        } catch (err) {
            logger.warn('proxy', 'memory_retrieval_failed', {
                project_id: projectId,
                error: err instanceof Error ? err.message : String(err),
            });
            mode = 'passthrough';
        }
    }

    // CE requires explicit environment variable keys for standard endpoints
    const upstreamKey = env.UPSTREAM_LLM_API_KEY;

    // Bootstrap injection
    const hasMarker = c.get('hasMarker') ?? false;
    if (!hasMarker && projectId && projectId !== 'default') {
        modifiedMessages = injectBootstrapInstruction(
            modifiedMessages as Array<{ role: string; content?: string | null }>,
            projectId
        ) as typeof payload.messages;
    }

    if (!upstreamKey) {
        logger.warn('proxy', 'upstream_key_not_configured', {
            project_id: projectId,
            provider,
            model: validation.data.model,
        });
        return c.json({
            error: {
                message: `No ${provider} API key configured. Set UPSTREAM_LLM_API_KEY env var in your docker-compose.yml`,
                type: 'invalid_request_error',
            },
        }, 400);
    }

    const forwardHeaders = new Headers();
    const originalHeaders = c.req.raw.headers;

    const BLOCKED_HEADERS = new Set([
        'host', 'content-length', 'connection', 'keep-alive',
        'transfer-encoding', 'upgrade', 'expect',
        'proxy-authenticate', 'proxy-authorization',
    ]);

    originalHeaders.forEach((value, key) => {
        const lowerKey = key.toLowerCase();
        if (
            !lowerKey.startsWith('x-cr-') &&
            !BLOCKED_HEADERS.has(lowerKey)
        ) {
            forwardHeaders.set(key, value);
        }
    });

    forwardHeaders.set('Authorization', `Bearer ${upstreamKey}`);
    forwardHeaders.set('Content-Type', 'application/json');

    const originalUrlHeader = c.req.header('X-CR-Original-Url');
    const upstreamUrl = originalUrlHeader ? originalUrlHeader : `${env.UPSTREAM_LLM_BASE_URL}/chat/completions`;

    const forwardPayload = sanitizeForUpstream(
        { ...payload, messages: modifiedMessages },
        projectId,
    );

    let upstreamResponse: Response;
    try {
        upstreamResponse = await fetch(upstreamUrl, {
            method: 'POST',
            headers: forwardHeaders,
            body: JSON.stringify(forwardPayload),
        });
    } catch (err) {
        logger.error('proxy', 'upstream_request_failed', {
            project_id: projectId,
            error: err instanceof Error ? err.message : String(err),
        });
        return c.json({ error: { message: 'Failed to connect to upstream LLM', type: 'upstream_error' } }, 502);
    }

    if (!upstreamResponse.ok && !upstreamResponse.body) {
        const errorText = await upstreamResponse.text().catch(() => 'Unknown error');

        logger.error('proxy', 'upstream_error_response', {
            project_id: projectId,
            status: upstreamResponse.status,
            error: errorText.slice(0, 500),
        });

        const clientMessage = upstreamResponse.status === 429
            ? 'Upstream rate limit exceeded. Please retry after a moment.'
            : upstreamResponse.status >= 500
                ? 'Upstream LLM service is temporarily unavailable.'
                : `Upstream returned error ${upstreamResponse.status}.`;

        return c.json({ error: { message: clientMessage, type: 'upstream_error' } }, upstreamResponse.status as 400);
    }

    const latencyMs = Date.now() - startTime;

    c.header('X-CR-Latency-Ms', String(latencyMs));
    c.header('X-CR-Project-Id', projectId);
    c.header('X-CR-Mode', mode);
    c.header('X-CR-Memories-Injected', String(memoriesInjected));

    logger.info('proxy', 'request_completed', {
        project_id: projectId,
        latency_ms: latencyMs,
        mode,
        memories_count: memoriesInjected,
    });

    if (payload.stream && upstreamResponse.body) {
        const contentType = upstreamResponse.headers.get('Content-Type');
        if (contentType) c.header('Content-Type', contentType);

        c.status(upstreamResponse.status as 200);

        return stream(c, async (s) => {
            if (memoriesInjected > 0) {
                const icon = mode === 'active' ? '🧠' : '⚡';
                const label = memoriesInjected === 1 ? 'memory' : 'memories';
                const statusContent = `${icon} _CR: ${memoriesInjected} ${label} · ${latencyMs}ms_\n\n`;
                const statusChunk = `data: ${JSON.stringify({
                    id: 'cr-status',
                    object: 'chat.completion.chunk',
                    created: Math.floor(Date.now() / 1000),
                    model: payload.model,
                    choices: [{ index: 0, delta: { content: statusContent }, finish_reason: null }],
                })}\n\n`;
                await s.write(new TextEncoder().encode(statusChunk));
            }

            const reader = upstreamResponse.body!.getReader();
            const accumulatedChunks: Uint8Array[] = [];
            let totalBytes = 0;

            try {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;

                    await s.write(value);

                    if (totalBytes < MAX_RESPONSE_BYTES) {
                        accumulatedChunks.push(value);
                        totalBytes += value.byteLength;
                    }
                }
            } catch (err) {
                logger.error('proxy', 'stream_pipe_error', {
                    project_id: projectId,
                    error: err instanceof Error ? err.message : String(err),
                });
            } finally {
                reader.releaseLock();

                const fullResponse = new TextDecoder().decode(
                    concatUint8Arrays(accumulatedChunks)
                );

                enqueueIngestion({
                    messages: payload.messages as IngestionJobData['messages'],
                    response: fullResponse,
                    projectId,
                    clientId
                }).catch(() => { });
            }
        });
    }

    c.status(upstreamResponse.status as 200);
    const nonStreamContentType = upstreamResponse.headers.get('Content-Type');
    if (nonStreamContentType) c.header('Content-Type', nonStreamContentType);
    const responseBody = await upstreamResponse.text();

    enqueueIngestion({
        messages: payload.messages as IngestionJobData['messages'],
        response: responseBody,
        projectId,
        clientId
    }).catch(() => { });

    return c.body(responseBody);
});

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
    const totalLength = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    const result = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return result;
}

function detectProvider(model: string): string {
    const m = model.toLowerCase();
    if (m.startsWith('gpt-') || m.startsWith('o1-') || m.startsWith('o3-') || m.startsWith('o4-') || m.startsWith('codex-')) return 'openai';
    if (m.startsWith('claude-')) return 'anthropic';
    if (m.startsWith('gemini-')) return 'gemini';
    if (m.startsWith('mistral-') || m.startsWith('mixtral-') || m.startsWith('pixtral-') || m.startsWith('codestral-')) return 'mistral';
    if (m.startsWith('grok-')) return 'xai';
    if (m.startsWith('command-')) return 'cohere';
    if (m.startsWith('deepseek-')) return 'deepseek';
    if (m.startsWith('llama-') || m.startsWith('qwen-') || m.startsWith('phi-')) return 'custom';
    return 'openai';
}

export { completions, detectProvider };
