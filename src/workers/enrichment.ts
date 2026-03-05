import { env } from '../config/env';
import { logger } from '../observability/logger';

export interface EnrichmentResult {
    enrichedContent: string;
    chunkType: 'arch_decision' | 'bug_fix' | 'api_usage' | 'code_pattern' | 'general';
    entities: string[];
    tags: string[];
    confidenceScore: number;
    isDuplicate: boolean;
}

/**
 * Enrich a single chunk via a fast LLM (e.g. gpt-4o-mini).
 */
export async function enrichChunk(content: string): Promise<EnrichmentResult> {
    const apiKey = env.ENRICHMENT_API_KEY || env.UPSTREAM_LLM_API_KEY;
    const baseUrl = env.ENRICHMENT_API_BASE_URL || env.UPSTREAM_LLM_BASE_URL;

    if (!apiKey || !env.ENRICHMENT_ENABLED) {
        return fallback(content);
    }

    try {
        const response = await fetch(
            `${baseUrl}/chat/completions`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey}`,
                },
                body: JSON.stringify({
                    model: env.ENRICHMENT_MODEL,
                    response_format: { type: 'json_object' },
                    messages: [
                        { role: 'system', content: ENRICHMENT_SYSTEM_PROMPT },
                        { role: 'user', content },
                    ],
                    temperature: 0.1,
                    max_tokens: 1024,
                }),
                signal: AbortSignal.timeout(15_000),
            }
        );

        if (!response.ok) {
            return fallback(content);
        }

        const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
        const raw = data.choices?.[0]?.message?.content;
        if (!raw) return fallback(content);

        let parsed: Partial<EnrichmentResult>;
        try {
            const cleaned = raw.replace(/^```json\s*/, '').replace(/^```\s*/, '').replace(/```$/, '').trim();
            parsed = JSON.parse(cleaned);
        } catch {
            return fallback(content);
        }

        return {
            enrichedContent: typeof parsed.enrichedContent === 'string'
                ? parsed.enrichedContent.slice(0, 2000)
                : content,
            chunkType: isValidChunkType(parsed.chunkType)
                ? parsed.chunkType
                : 'general',
            entities: Array.isArray(parsed.entities)
                ? parsed.entities.filter(e => typeof e === 'string').slice(0, 10)
                : [],
            tags: Array.isArray(parsed.tags)
                ? parsed.tags.filter(e => typeof e === 'string').map(t => t.toLowerCase().trim()).slice(0, 5)
                : [],
            confidenceScore: typeof parsed.confidenceScore === 'number'
                ? Math.max(0, Math.min(1, parsed.confidenceScore))
                : 0.5,
            isDuplicate: parsed.isDuplicate === true,
        };
    } catch {
        return fallback(content);
    }
}

/**
 * Batch-enrich chunks.
 */
export async function enrichBatch(
    chunks: Array<{ content: string; index: number }>
): Promise<Map<number, EnrichmentResult>> {
    const results = new Map<number, EnrichmentResult>();
    const apiKey = env.ENRICHMENT_API_KEY || env.UPSTREAM_LLM_API_KEY;

    if (!apiKey || !env.ENRICHMENT_ENABLED) {
        for (const chunk of chunks) {
            results.set(chunk.index, fallback(chunk.content));
        }
        return results;
    }

    const batchSize = env.ENRICHMENT_BATCH_SIZE;
    const delayMs = env.ENRICHMENT_BATCH_DELAY_MS;

    for (let i = 0; i < chunks.length; i += batchSize) {
        const batch = chunks.slice(i, i + batchSize);

        const batchResults = await Promise.allSettled(
            batch.map(chunk => enrichChunk(chunk.content))
        );

        for (let j = 0; j < batch.length; j++) {
            const result = batchResults[j]!;
            results.set(
                batch[j]!.index,
                result.status === 'fulfilled' ? result.value : fallback(batch[j]!.content)
            );
        }

        if (i + batchSize < chunks.length && delayMs > 0) {
            await new Promise(resolve => setTimeout(resolve, delayMs));
        }
    }

    return results;
}

function fallback(content: string): EnrichmentResult {
    return {
        enrichedContent: content,
        chunkType: 'general',
        entities: [],
        tags: [],
        confidenceScore: 0.5,
        isDuplicate: false,
    };
}

function isValidChunkType(v: unknown): v is EnrichmentResult['chunkType'] {
    return typeof v === 'string' &&
        ['arch_decision', 'bug_fix', 'api_usage', 'code_pattern', 'general'].includes(v);
}

const ENRICHMENT_SYSTEM_PROMPT = `You are a technical memory curator. Your job is to transform raw conversational chunks into atomic, self-contained technical facts worth storing long-term.

Respond ONLY with valid JSON:
{
  "enrichedContent": "Rewritten atomic technical proposition (max 200 words, self-contained, no pronouns).",
  "chunkType": "arch_decision | bug_fix | api_usage | code_pattern | general",
  "entities": ["Redis", "BullMQ"] (max 10 specific tech names — NOT generic words like 'user', 'system', 'function'),
  "tags": ["caching", "backend", "performance"] (max 5 searchable categories — lowercase),
  "confidenceScore": 0.0 to 1.0,
  "isDuplicate": false
}

== confidenceScore RULES (follow strictly) ==
- 0.0–0.15 → Pure filler: greetings, ack phrases ("ok", "thanks", "got it", "oi", "sim", "?", single words/emoji)
- 0.16–0.35 → Low value: vague requests without context, unclear questions, navigation commands ("show me", "what about")
- 0.36–0.60 → Moderate: general programming context, non-specific discussions
- 0.61–0.85 → High value: specific technical decisions, config values, API details with names/versions
- 0.86–1.00 → Critical: architectural choices, bug root causes with code, performance findings with numbers

== isDuplicate RULES ==
- true if: chunk is filler/acknowledgement, single word/emoji, pure question with no context, or exact repetition
- true if confidenceScore < 0.20
- false otherwise

== chunkType RULES ==
- arch_decision: design choices, framework selections, trade-offs, "we chose X because Y"
- bug_fix: root cause + fix. Must mention both problem AND solution
- api_usage: endpoint paths, request formats, authentication — with actual values
- code_pattern: algorithms, implementation patterns — reference the pattern NAME
- general: everything else that has value (confidenceScore >= 0.20)

== tags RULES ==
- Max 5 tags. Only include highly relevant ones.

== enrichedContent RULES ==
- Write a PROPOSITION ("X does Y in context Z"), not a summary ("Discussion about X")
- Must be self-contained — reader has zero context about the conversation
- Strip filler phrases, keep only the technical claim
- If isDuplicate=true, set enrichedContent to the raw input unchanged`;
