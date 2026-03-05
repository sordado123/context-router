import { expect, test, describe, beforeAll, afterAll } from 'bun:test';
import { getSql, closeSql } from '../src/cache/database';
import { upsertMemory, searchSimilar } from '../src/memory/repository';

describe('Context Router CE - Memory Repository', () => {
    let sql: ReturnType<typeof getSql>;

    beforeAll(async () => {
        // Assume the test DB is context_router_ce running on 54322 as per docker-compose
        process.env.DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/context_router_ce';
        sql = getSql();
        await sql`DELETE FROM memories`;
    });

    afterAll(async () => {
        await closeSql();
    });

    test('Upserts a memory successfully', async () => {
        // 1024 flat array for bit mock (voyage ai outputs 1024 bits)
        const mockEmbedding = '1'.repeat(20) + '0'.repeat(1004);

        const memoryId = await upsertMemory({
            projectId: 'test-project',
            clientId: 'bun-test',
            content: 'The user prefers functional programming instead of OOP.',
            contentHash: 'hash12345',
            tokenCount: 15,
            source: 'user',
            embedding: mockEmbedding,
            memorySource: 'conversation'
        });

        expect(memoryId).toBeTruthy();

        // Verify it was inserted
        const rows = await sql`SELECT content FROM memories WHERE id = ${memoryId}::uuid`;
        expect(rows.length).toBe(1);
        expect(rows[0].content).toContain('functional programming');
    });

    test('Searches memories using mock embedding', async () => {
        const mockEmbedding = '1'.repeat(20) + '0'.repeat(1004);

        const results = await searchSimilar(mockEmbedding, {
            projectId: 'test-project',
            limit: 5
        });

        expect(results).toBeArray();
    });
});
