import { getSql } from '../cache/database';
import { logger } from '../observability/logger';

export interface MemoryRow {
    id: string;
    project_id: string;
    content: string;
    content_hash: string;
    client_id: string;
    token_count: number;
    access_count: number;
    source: string;
    parent_id: string | null;
    created_at: string;
    updated_at: string;
    last_accessed_at: string | null;
    hamming_distance?: number;
    rrf_score?: number;
    relationship_count?: number;
    enriched_content?: string;
    chunk_type?: string;
    entities?: string[];
    confidence_score?: number;
    // Graph relationship fields
    relationship_type?: string | null;
    relationship_confidence?: number | null;
}

export interface UpsertMemoryInput {
    projectId: string;
    clientId: string;
    content: string;
    contentHash: string;
    tokenCount: number;
    source: 'user' | 'assistant';
    embedding: string;
    parentId?: string;
    memorySource?: 'conversation' | 'metadata' | 'tool_result' | 'command';
    enrichedContent?: string;
    chunkType?: 'arch_decision' | 'bug_fix' | 'api_usage' | 'code_pattern' | 'general';
    entities?: string[];
    confidenceScore?: number;
}

export interface SearchOptions {
    projectId: string;
    limit?: number;
}

/**
 * Binary HNSW search via postgres.js.
 * Community Edition: simplified schema without users/orgs.
 */
export async function searchSimilar(
    queryEmbedding: string,
    options: SearchOptions & { queryText?: string }
): Promise<MemoryRow[]> {
    const { projectId, limit = 20, queryText } = options;
    const startMs = performance.now();

    try {
        const sql = getSql();

        // Calling the CE version of search_memories
        const rows = await sql<MemoryRow[]>`
            SELECT * FROM search_memories(
                ${queryEmbedding}::bit(1024),
                ${queryText ?? null}::text,
                ${projectId}::text,
                ${limit}::int,
                ${0.40}::float,
                ${60}::int
            )
        `;

        const elapsed = performance.now() - startMs;

        if (elapsed > 50) {
            logger.warn('memory', 'search_slow', {
                project_id: projectId,
                latency_ms: Math.round(elapsed),
            });
        }

        return rows;
    } catch (err) {
        const elapsed = performance.now() - startMs;
        logger.error('memory', 'search_failed', {
            project_id: projectId,
            latency_ms: Math.round(elapsed),
            error: err instanceof Error ? err.message : String(err),
        });
        return [];
    }
}

/**
 * Upsert memory via postgres.js — single query with ON CONFLICT.
 */
export async function upsertMemory(input: UpsertMemoryInput): Promise<string | null> {
    try {
        const sql = getSql();

        const result = await sql<{ id: string }[]>`
            INSERT INTO memories (
                project_id, client_id,
                content, enriched_content, chunk_type, entities, confidence_score,
                content_hash, token_count,
                source, embedding, parent_id
            ) VALUES (
                ${input.projectId}::text,
                ${input.clientId},
                ${input.content},
                ${input.enrichedContent ?? null},
                ${input.chunkType ?? 'general'},
                ${input.entities ? JSON.stringify(input.entities) : '[]'}::jsonb,
                ${input.confidenceScore ?? 1.0}::float,
                ${input.contentHash},
                ${input.tokenCount},
                ${input.source},
                ${input.embedding}::bit(1024),
                ${input.parentId ?? null}
            )
            ON CONFLICT (content_hash, project_id)
            DO UPDATE SET
                updated_at = now()
            RETURNING id
        `;
        return result[0]?.id ?? null;
    } catch (err) {
        logger.error('memory', 'upsert_failed', {
            project_id: input.projectId,
            error: err instanceof Error ? err.message : String(err),
        });
        return null;
    }
}

/**
 * Batch-check which content hashes already exist in the DB.
 */
export async function checkExistingHashes(
    hashes: string[],
    projectId: string,
): Promise<Set<string>> {
    const existing = new Set<string>();
    if (hashes.length === 0) return existing;

    try {
        const sql = getSql();
        const rows = await sql<{ content_hash: string }[]>`
            SELECT content_hash FROM memories
            WHERE project_id = ${projectId}::text
            AND content_hash = ANY(${hashes})
        `;
        for (const row of rows) {
            existing.add(row.content_hash);
        }
    } catch (err) {
        logger.error('memory', 'batch_hash_check_failed', {
            project_id: projectId,
            error: err instanceof Error ? err.message : String(err),
        });
    }
    return existing;
}

/**
 * Batch update last_accessed_at and access_count for injected memories.
 */
export async function touchMemories(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    try {
        const sql = getSql();
        await sql`
            UPDATE memories
            SET last_accessed_at = now(),
                access_count = access_count + 1
            WHERE id = ANY(${ids}::uuid[])
        `;
    } catch {
        // Non-critical — swallow
    }
}

/** Batch-fetch parent memories by IDs in a single query. */
export async function getParentsBatch(
    parentIds: string[]
): Promise<Map<string, { content: string; token_count: number }>> {
    const result = new Map<string, { content: string; token_count: number }>();
    if (parentIds.length === 0) return result;

    try {
        const sql = getSql();
        const rows = await sql<{ id: string; content: string; token_count: number }[]>`
            SELECT id, content, token_count
            FROM memories
            WHERE id = ANY(${parentIds}::uuid[])
        `;

        for (const row of rows) {
            result.set(String(row.id), { content: String(row.content), token_count: Number(row.token_count) });
        }
    } catch (err) {
        logger.error('memory', 'get_parents_failed', {
            error: err instanceof Error ? err.message : String(err),
        });
    }

    return result;
}

/**
 * Fast-count total active memories for a project (Scale Warning hook).
 */
export async function countMemories(projectId: string): Promise<number> {
    try {
        const sql = getSql();
        const rows = await sql<{ count: string }[]>`
            SELECT count(*)
            FROM memories
            WHERE project_id = ${projectId}::text
        `;
        return parseInt(rows[0]?.count ?? '0', 10);
    } catch (err) {
        logger.error('memory', 'count_failed', {
            project_id: projectId,
            error: err instanceof Error ? err.message : String(err),
        });
        return 0;
    }
}
