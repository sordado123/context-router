import { searchSimilar, getParentsBatch, touchMemories, type MemoryRow, type SearchOptions } from './repository';
import { getSql } from '../cache/database';
import { countTokens } from '../context/token-counter';
import { logger } from '../observability/logger';

export interface SearchResult {
    memories: MemoryRow[];
    totalTokens: number;
    discarded: number;
    isColdStart: boolean;
}

/**
 * Full search + ranking pipeline (Community Edition):
 * 1. pgvector HNSW search with hybrid RRF text search
 * 2. Hybrid re-ranking: RRF score + recency + keystone boost
 * 3. Parent document expansion (batch fetch)
 * 4. Token budget pruning
 */
export async function searchMemories(
    queryEmbedding: string,
    options: SearchOptions & { clientId: string; model?: string; queryText?: string; tokenBudget: number }
): Promise<SearchResult> {
    const startMs = performance.now();
    const { tokenBudget } = options;

    // Step 1: Binary Hybrid search
    const candidates = await searchSimilar(queryEmbedding, options);

    if (candidates.length === 0) {
        return { memories: [], totalTokens: 0, discarded: 0, isColdStart: true };
    }

    // Step 2: Hybrid re-ranking
    const ranked = candidates
        .map(m => ({
            ...m,
            _finalScore: computeScore(m),
        }))
        .sort((a, b) => a._finalScore - b._finalScore);

    // Step 3 & 3.5: Run parent document expansion and relationship search concurrently
    const [parentsResult, relationAugmented] = await Promise.all([
        expandParents(ranked),
        fetchRelatedMemories(ranked, options)
    ]);

    const { expanded, deduplicated } = parentsResult;

    // Merge expanded parents with related memories
    const existingIds = new Set(expanded.map(m => m.id));
    for (const rel of relationAugmented) {
        if (!existingIds.has(rel.id)) {
            existingIds.add(rel.id);
            expanded.push({ ...rel, _finalScore: 100 } as any);
        }
    }

    // Step 4: Token budget pruning
    const CODE_BLOCK_REGEX = /```[\s\S]*?```/;
    const toInject: MemoryRow[] = [];
    let totalTokens = 0;
    let discarded = 0;

    for (const memory of expanded) {
        const injectedContent = memory.content;
        const actualTokens = countTokens(injectedContent);
        const remaining = tokenBudget - totalTokens;

        if (actualTokens <= remaining) {
            toInject.push(memory);
            totalTokens += actualTokens;
            continue;
        }

        discarded++;
    }

    // Step 5: Touch accessed memories
    if (toInject.length > 0) {
        touchMemories(toInject.map(m => m.id)).catch(() => { });
    }

    const elapsed = performance.now() - startMs;
    logger.info('memory', 'search_completed', {
        project_id: options.projectId,
        client_id: options.clientId,
        token_budget: tokenBudget,
        latency_ms: Math.round(elapsed),
        candidates: candidates.length,
        memories_count: toInject.length,
    });

    return {
        memories: toInject,
        totalTokens,
        discarded,
        isColdStart: false,
    };
}

/**
 * Intelligent scoring for Community Edition
 */
function computeScore(memory: MemoryRow): number {
    let score = memory.rrf_score ?? 0;

    // Temporal decay (> 30 days)
    const ageInDays = (Date.now() - new Date(memory.created_at).getTime()) / (1000 * 60 * 60 * 24);
    if (ageInDays > 30) {
        score -= Math.min(0.15, (ageInDays - 30) / 300);
    }

    const accessCount = memory.access_count ?? 0;
    if (accessCount > 0) {
        score += Math.min(0.10, accessCount * 0.005);
    }

    const keystoneCount = memory.relationship_count ?? 0;
    if (keystoneCount > 0) {
        score += Math.min(0.10, keystoneCount * 0.02);
    }

    return score;
}

async function expandParents<T extends MemoryRow>(memories: T[]): Promise<{
    expanded: T[];
    deduplicated: number;
}> {
    const parentIds = new Set<string>();
    for (const memory of memories) {
        if (memory.parent_id) parentIds.add(memory.parent_id);
    }

    if (parentIds.size === 0) return { expanded: memories, deduplicated: 0 };

    let parentMap: Map<string, { content: string; token_count: number }>;
    try {
        parentMap = await getParentsBatch([...parentIds]);
    } catch {
        return { expanded: memories, deduplicated: 0 };
    }

    const result: T[] = [];
    const seenParents = new Set<string>();

    for (const memory of memories) {
        if (memory.parent_id && !seenParents.has(memory.parent_id)) {
            seenParents.add(memory.parent_id);
            const parent = parentMap.get(memory.parent_id);
            if (parent) {
                result.push({
                    ...memory,
                    content: parent.content,
                    token_count: parent.token_count,
                });
                continue;
            }
        } else if (memory.parent_id && seenParents.has(memory.parent_id)) {
            continue;
        }

        result.push(memory);
    }

    return {
        expanded: result,
        deduplicated: memories.length - result.length,
    };
}

async function fetchRelatedMemories<T extends MemoryRow>(
    memories: T[],
    options: SearchOptions
): Promise<T[]> {
    if (memories.length === 0) return memories;

    const topIds = memories.slice(0, 3).map(m => m.id);
    const existingIds = new Set(memories.map(m => m.id));

    try {
        const sql = getSql();
        const related = await sql<MemoryRow[]>`
            SELECT m.*,
                   mr.relationship_type,
                   mr.confidence as relationship_confidence
            FROM memory_relationships mr
            JOIN memories m ON m.id = mr.to_memory_id
            WHERE mr.from_memory_id = ANY(${topIds}::uuid[])
              AND mr.confidence > 0.6
            ORDER BY mr.confidence DESC
            LIMIT 5
        `;

        const augmented: T[] = [...memories];
        for (const rel of related) {
            if (!existingIds.has(rel.id)) {
                existingIds.add(rel.id);
                augmented.push(rel as T);
            }
        }

        return augmented;
    } catch {
        return memories;
    }
}
