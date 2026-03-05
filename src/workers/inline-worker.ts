import { logger } from '../observability/logger';
import { chunkContent } from './chunking';
import { shouldIgnoreContent } from './contextignore';
import { extractToolResults, formatToolContent } from './tool-parser';
import { getEmbedding } from '../lib/embeddings/voyage';
import { upsertMemory, checkExistingHashes, countMemories } from '../memory/repository';
import { enrichBatch } from './enrichment';

export interface IngestionJobData {
    messages: Array<{
        role: string;
        content?: string | null;
        tool_calls?: Array<{
            id: string;
            type: 'function';
            function: { name: string; arguments: string };
        }>;
        tool_call_id?: string;
        name?: string;
    }>;
    response: string;
    projectId: string;
    clientId: string;
}

export function extractAssistantContent(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';

    let content: string;
    if (raw.includes('data:')) {
        const parts: string[] = [];
        for (const line of raw.split('\n')) {
            if (!line.startsWith('data: ')) continue;
            const json = line.slice(6).trim();
            if (json === '[DONE]') break;
            try {
                const chunk = JSON.parse(json) as { choices?: Array<{ delta?: { content?: string } }> };
                const c = chunk.choices?.[0]?.delta?.content;
                if (c) parts.push(c);
            } catch { }
        }
        content = parts.join('');
    } else {
        try {
            const json = JSON.parse(trimmed) as { choices?: Array<{ message?: { content?: string } }> };
            content = json.choices?.[0]?.message?.content ?? '';
        } catch {
            content = trimmed;
        }
    }

    return stripContextBlocks(content);
}

function stripContextBlocks(text: string): string {
    return text.replace(/\[CONTEXT[^\]]*\][\s\S]*?\[\/CONTEXT\]/g, '').trim();
}

const MIN_CONTENT_LENGTH = 50;
const JUNK_PATTERNS = /^(ok|okay|sim|yes|no|não|got it|thanks|obrigado|entendi|certo|sure|nice|great|cool|done|ready|pronto|feito|\?|\!|\.\.\.|\.\.|oi|hi|hey|olá|ola|tudo bem|tudo certo|perfeito|ótimo|otimo|certo|beleza|vlw|valeu|pow|eae|e aí|e ai|tá|ta|ok ok|okok|👍|👌|🙏|np|ty|thx|lgtm|wfm|ack|roger|copy|10x|ship it|lol|haha|rs|rsrs)\ *$/i;

/** Internal Queue for single-threaded processing (avoids BullMQ) */
const taskQueue: IngestionJobData[] = [];
let isProcessing = false;

export async function enqueueIngestion(data: IngestionJobData): Promise<void> {
    taskQueue.push(data);
    logger.info('worker', 'ingestion_enqueued', { project_id: data.projectId, queue_depth: taskQueue.length });

    if (!isProcessing) {
        processNextAsync();
    }
}

/** Fire-and-forget loop */
function processNextAsync() {
    isProcessing = true;
    setTimeout(async () => {
        try {
            await processQueue();
        } catch (err) {
            logger.error('worker', 'queue_loop_failed', { error: String(err) });
        } finally {
            if (taskQueue.length > 0) {
                processNextAsync();
            } else {
                isProcessing = false;
            }
        }
    }, 0);
}

async function processQueue() {
    const job = taskQueue.shift();
    if (!job) return;

    const { messages, response, projectId, clientId } = job;
    const startMs = performance.now();

    try {
        const contentParts: Array<{ text: string; source: 'user' | 'assistant'; memorySource: 'conversation' | 'tool_result' }> = [];

        for (const msg of messages) {
            if (typeof msg.content === 'string' && msg.content.trim()) {
                if (msg.role === 'system') continue;
                if (await shouldIgnoreContent(msg.content)) continue;

                const cleaned = stripContextBlocks(msg.content);
                if (cleaned.length < MIN_CONTENT_LENGTH || JUNK_PATTERNS.test(cleaned)) continue;

                contentParts.push({ text: cleaned, source: msg.role === 'assistant' ? 'assistant' : 'user', memorySource: 'conversation' });
            }
        }

        const assistantContent = extractAssistantContent(response);
        if (assistantContent.trim()) {
            contentParts.push({ text: assistantContent, source: 'assistant', memorySource: 'conversation' });
        }

        const toolResults = extractToolResults(messages);
        for (const tool of toolResults) {
            const formatted = formatToolContent(tool);
            if (formatted.length >= MIN_CONTENT_LENGTH) {
                contentParts.push({ text: formatted, source: 'assistant', memorySource: 'tool_result' });
            }
        }

        const allChunks: Array<{ content: string; tokenCount: number; source: 'user' | 'assistant'; memorySource: 'conversation' | 'tool_result' }> = [];

        for (const part of contentParts) {
            const chunks = chunkContent(part.text);
            for (const chunk of chunks) {
                const sourceLabel = `[${part.source}]`;
                const labeledContent = chunk.isCodeBlock ? chunk.content : `${sourceLabel} ${chunk.content}`;
                allChunks.push({ content: labeledContent, tokenCount: chunk.tokenCount + 1, source: part.source, memorySource: part.memorySource });
            }
        }

        if (allChunks.length === 0) return;

        const hashes = await Promise.all(allChunks.map((c) => sha256(c.content)));
        const existingHashes = await checkExistingHashes(hashes, projectId);

        const newIndices: number[] = [];
        for (let i = 0; i < hashes.length; i++) {
            if (!existingHashes.has(hashes[i]!)) newIndices.push(i);
        }

        if (newIndices.length === 0) return;

        // Call LLM Enrichment to filter junk and boost FTS BM25 matching
        const newChunks = newIndices.map(idx => ({ content: allChunks[idx]!.content, index: idx }));
        const enrichedResults = await enrichBatch(newChunks);

        // Vectorize sequentially
        let upserted = 0;
        let embeddingMisses = 0;
        let discarded = 0;

        for (const idx of newIndices) {
            const chunk = allChunks[idx]!;
            const hash = hashes[idx]!;
            const enriched = enrichedResults.get(idx);

            if (enriched && (enriched.confidenceScore < 0.20 || enriched.isDuplicate)) {
                discarded++;
                continue;
            }

            // Call Voyage iteratively to prevent overwhelming it with massive parallel calls if no batch endpoint
            const textToEmbed = enriched ? (enriched.enrichedContent || chunk.content) : chunk.content;
            const embedding = await getEmbedding(textToEmbed);
            if (!embedding) {
                embeddingMisses++;
                continue;
            }

            await upsertMemory({
                projectId,
                clientId,
                content: chunk.content,
                contentHash: hash,
                tokenCount: chunk.tokenCount,
                source: chunk.source,
                embedding,
                memorySource: chunk.memorySource,
                enrichedContent: enriched?.enrichedContent,
                chunkType: enriched?.chunkType,
                entities: enriched?.entities,
                confidenceScore: enriched?.confidenceScore,
            });
            upserted++;
        }

        const elapsed = performance.now() - startMs;
        const totalMemories = await countMemories(projectId);

        logger.info('worker', 'ingestion_completed', {
            project_id: projectId,
            latency_ms: Math.round(elapsed),
            memories_count: upserted,
            skipped_existing: hashes.length - newIndices.length,
            discarded_junk: discarded,
            embedding_misses: embeddingMisses,
            total_active_memories: totalMemories
        } as Record<string, unknown>);

        const thresholdCrossed = Math.floor((totalMemories - upserted) / 1000) < Math.floor(totalMemories / 1000);

        if (totalMemories >= 5000 && thresholdCrossed) {
            logger.warn('worker', 'memory_count_high', {
                project_id: projectId,
                count: totalMemories,
                suggestion: 'Consider archiving old memories or starting a new project'
            } as Record<string, unknown>);

            console.warn(`\n⚠️  Warning: ${totalMemories.toLocaleString()} memories in project '${projectId}'`);
            console.warn(`   Large projects without memory consolidation may experience:`);
            console.warn(`   • Slower queries`);
            console.warn(`   • Token budget overflow`);
            console.warn(`   • Manual cleanup needed\n`);
        }

    } catch (err) {
        logger.error('worker', 'ingestion_failed', {
            project_id: projectId,
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

async function sha256(content: string): Promise<string> {
    const encoder = new TextEncoder();
    const data = encoder.encode(content);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}
