import { Hono } from 'hono';
import type { RouterVariables } from '../../types/context';
import { getSql } from '../../cache/database';

const health = new Hono<{ Variables: RouterVariables }>();

const startedAt = Date.now();

health.get('/health', async (c) => {
    const checks: Record<string, 'ok' | 'error'> = {};

    // Postgres check (lightweight — just verify connectivity)
    try {
        const sql = getSql();
        await sql`SELECT 1`;
        checks.postgres = 'ok';
    } catch {
        checks.postgres = 'error';
    }

    const allOk = Object.values(checks).every((v) => v === 'ok');

    // Use a placeholder projectId 'default' for global CE view, or could parse from header
    const projectId = c.req.header('X-CR-Project') || 'default';
    let totalMemories = 0;
    try {
        const rows = await getSql() <{ count: string }[]>`SELECT count(*) FROM memories WHERE project_id = ${projectId}::text`;
        totalMemories = parseInt(rows[0]?.count ?? '0', 10);
    } catch { }

    return c.json({
        status: allOk ? 'ok' : 'degraded',
        version: '0.1.0-ce',
        uptime: Math.floor((Date.now() - startedAt) / 1000),
        checks,
        limits: {
            total_memories: totalMemories,
            warning_threshold: 5000,
            critical_threshold: 10000
        },
        recommendations: totalMemories >= 5000 ? [
            "Consider archiving old projects or manually cleaning up memories to maintain performance."
        ] : []
    }, allOk ? 200 : 503);
});

export { health };
