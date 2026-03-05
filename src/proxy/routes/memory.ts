import { Hono } from 'hono';
import type { RouterVariables } from '../../types/context';
import { logger } from '../../observability/logger';
import { getEmbedding } from '../../lib/embeddings/voyage';
import { searchMemories } from '../../memory/search';
import { calculateDynamicBudget } from '../../context/token-counter';
import { getSql } from '../../cache/database';
import { enqueueIngestion } from '../../workers/inline-worker';
import { z } from 'zod';

const memory = new Hono<{ Variables: RouterVariables }>();

// ── CE: Simplified Schemas ──

const querySchema = z.object({
    query: z.string().min(1).max(4000),
    project_id: z.string().optional(),
    limit: z.number().int().min(1).max(50).optional(),
});

const saveSchema = z.object({
    content: z.string().min(1).max(10000),
    project_id: z.string().optional(),
    source: z.enum(['user', 'assistant']).optional(),
});

// ── POST /api/memory/query ──
// Synchronous search for CE clients. Calls Voyage directly.

memory.post('/query', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = querySchema.safeParse(body);

    if (!parsed.success) {
        return c.json({
            error: { message: 'Invalid request', details: parsed.error.issues },
        }, 400);
    }

    const { query, project_id, limit } = parsed.data;
    const clientId = c.get('clientId') ?? 'mcp';

    try {
        const embedding = await getEmbedding(query);

        if (!embedding) {
            return c.json({
                memories: [],
                message: 'Embedding service unavailable. Try again shortly.',
                is_cold_start: false,
            });
        }

        const tokenBudget = calculateDynamicBudget(query, 'gpt-4o');

        const result = await searchMemories(embedding, {
            projectId: project_id ?? 'default',
            clientId,
            limit,
            tokenBudget,
            queryText: query,
        });

        return c.json({
            memories: result.memories.map((m) => ({
                id: m.id,
                content: m.content,
                client_id: m.client_id,
                confidence: m.confidence_score,
                source: m.source,
                created_at: m.created_at,
            })),
            total_tokens: result.totalTokens,
            is_cold_start: result.isColdStart,
        });
    } catch (err) {
        logger.error('memory', 'api_query_failed', {
            error: err instanceof Error ? err.message : String(err),
        });
        return c.json({ error: { message: 'Query failed' } }, 500);
    }
});

// ── POST /api/memory/save ──
// Manually save a memory in CE. 

memory.post('/save', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = saveSchema.safeParse(body);

    if (!parsed.success) {
        return c.json({
            error: { message: 'Invalid request', details: parsed.error.issues },
        }, 400);
    }

    const { content, project_id, source } = parsed.data;
    const clientId = c.get('clientId') ?? 'mcp';

    try {
        // Enqueue via inline worker
        await enqueueIngestion({
            messages: [{ role: source ?? 'user', content }],
            response: '',
            projectId: project_id ?? 'default',
            clientId,
        });

        return c.json({ status: 'queued (inline)' }, 202);
    } catch (err) {
        logger.error('memory', 'api_save_failed', {
            error: err instanceof Error ? err.message : String(err),
        });
        return c.json({ error: { message: 'Save failed' } }, 500);
    }
});

// ── DELETE /api/memory/:id ──
// Delete a specific memory by ID (CE direct postgres interaction).

memory.delete('/:id', async (c) => {
    const memoryId = c.req.param('id');

    if (!memoryId?.match(/^[0-9a-f-]{36}$/i)) {
        return c.json({ error: { message: 'Invalid memory ID' } }, 400);
    }

    try {
        const sql = getSql();
        await sql`DELETE FROM memories WHERE id = ${memoryId}`;
        return c.json({ status: 'deleted', id: memoryId }, 200);
    } catch (err) {
        logger.error('memory', 'api_delete_error', {
            memory_id: memoryId,
            error: err instanceof Error ? err.message : String(err),
        });
        return c.json({ error: { message: 'Delete failed' } }, 500);
    }
});

// ── GET /api/memory/list ──
// Paginated memory list with minimal filters for local CE dashboard UI if needed.

const listSchema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    page_size: z.coerce.number().int().min(1).max(100).default(20),
    project_id: z.string().optional(),
    search: z.string().max(200).optional(),
});

memory.get('/list', async (c) => {
    const params = listSchema.safeParse({
        page: c.req.query('page'),
        page_size: c.req.query('page_size'),
        project_id: c.req.query('project_id'),
        search: c.req.query('search'),
    });

    if (!params.success) {
        return c.json({ error: { message: 'Invalid parameters', details: params.error.issues } }, 400);
    }

    try {
        const { page, page_size, project_id, search } = params.data;
        const offset = (page - 1) * page_size;
        const sql = getSql();

        let query = sql`SELECT id, project_id, content, created_at, source FROM memories WHERE 1=1`;

        if (project_id) {
            query = sql`${query} AND project_id = ${project_id}`;
        }

        if (search) {
            query = sql`${query} AND content ILIKE ${'%' + search + '%'}`;
        }

        const countQuery = sql`SELECT count(*) FROM (${query}) as sub`;
        query = sql`${query} ORDER BY created_at DESC LIMIT ${page_size} OFFSET ${offset}`;

        const [rows, countRes] = await Promise.all([query, countQuery]);

        return c.json({
            memories: rows,
            total: Number(countRes[0]?.count ?? 0),
            page,
            page_size
        });
    } catch (err) {
        logger.error('memory', 'api_list_error', {
            error: err instanceof Error ? err.message : String(err),
        });
        return c.json({ error: { message: 'List error' } }, 500);
    }
});


export { memory };
