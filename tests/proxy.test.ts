import { expect, test, describe, beforeAll, afterAll } from 'bun:test';
import { app } from '../src/proxy/app';
import { getSql, closeSql } from '../src/cache/database';
import { env } from '../src/config/env';

describe('Context Router CE - Memory API', () => {

    beforeAll(async () => {
        // Ensure standard environment
        process.env.CR_MASTER_KEY = 'test-master-key';
        process.env.VOYAGE_AI_API_KEY = 'test-voyage-key';

        await getSql()`DELETE FROM memories`;
    });

    afterAll(async () => {
        await closeSql();
    });

    test('Health check endpoint', async () => {
        const res = await app.request('/health');
        const text = await res.text();
        expect(res.status).toBeGreaterThan(0);
        const data = JSON.parse(text) as any;
        expect(data.status).toBe('ok');
        expect(data.version).toBe('0.1.0-ce');
    });

    test('Rejects request without Authorization header', async () => {
        const res = await app.request('/api/memory/query', {
            method: 'POST',
            body: JSON.stringify({ query: 'test' }),
            headers: {
                'Content-Type': 'application/json'
            }
        });

        const text = await res.text();
        expect(res.status).toBe(401);
        const data = JSON.parse(text) as any;
        expect(data.error.message).toBe('Missing Authorization header');
    });

    test('Rejects request with invalid CR_MASTER_KEY', async () => {
        const res = await app.request('/api/memory/query', {
            method: 'POST',
            body: JSON.stringify({ query: 'test' }),
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer wrong-key`
            }
        });

        const text = await res.text();
        expect(res.status).toBe(401);
    });

    test('Enforces request body limits (1MB)', async () => {
        const largeString = 'a'.repeat(2 * 1024 * 1024);

        const res = await app.request('/api/memory/query', {
            method: 'POST',
            body: JSON.stringify({ query: largeString }),
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer test-master-key`
            }
        });

        const text = await res.text();
        expect(res.status).toBe(413);
        const data = JSON.parse(text) as any;
        expect(data.error.message).toContain('Request body too large');
    });

});
