import { expect, test, describe, beforeAll, afterAll } from 'bun:test';
import { app } from '../src/proxy/app';
import { getSql, closeSql } from '../src/cache/database';
import { upsertMemory } from '../src/memory/repository';
import { env } from '../src/config/env';

// Mock upstream LLM server
let upstreamServer: ReturnType<typeof Bun.serve>;
let capturedUpstreamRequest: any = null;

describe('Context Router CE - RAG End-to-End Engine', () => {

    beforeAll(async () => {
        // Spin up a mock upstream LLM server
        upstreamServer = Bun.serve({
            port: 3999,
            async fetch(req) {
                const url = new URL(req.url);
                if (req.method === 'POST') {
                    if (url.pathname === '/v1/embeddings') {
                        return new Response(JSON.stringify({
                            data: [{ embedding: new Array(128).fill(255) }]
                        }), { headers: { 'Content-Type': 'application/json' } });
                    }
                    capturedUpstreamRequest = await req.json();
                    return new Response(JSON.stringify({
                        id: 'chatcmpl-mock',
                        object: 'chat.completion',
                        created: Date.now(),
                        model: capturedUpstreamRequest.model,
                        choices: [{
                            index: 0,
                            message: { role: 'assistant', content: 'This is a mocked response.' },
                            finish_reason: 'stop'
                        }],
                        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }
                    }), {
                        headers: { 'Content-Type': 'application/json' }
                    });
                }
                return new Response('Mock', { status: 200 });
            }
        });

        // Set environment variables for the proxy to use the mock
        env.CR_MASTER_KEY = 'test-master-key';
        env.UPSTREAM_LLM_API_KEY = 'sk-mock-key';
        env.UPSTREAM_LLM_BASE_URL = 'http://localhost:3999/v1';
        process.env.VOYAGE_AI_BASE_URL = 'http://localhost:3999/v1/embeddings';

        const sql = getSql();
        await sql`DELETE FROM memories`;

        // Seed a memory to ensure injection triggers
        // The mock server returns 128 elements of 255 (which is 11111111 in binary), so 1024 ones.
        const mockEmbedding = '1'.repeat(1024);
        await upsertMemory({
            projectId: 'e2e-project',
            clientId: 'bun-e2e',
            content: 'The system architecture uses Bun and Hono instead of Express.',
            contentHash: 'e2e-hash',
            tokenCount: 12,
            source: 'user',
            embedding: mockEmbedding,
            memorySource: 'conversation'
        });
    });

    afterAll(async () => {
        upstreamServer.stop(true);
        await closeSql();
    });

    test('Injects memories and forwards to upstream successfully', async () => {
        const payload = {
            model: 'gpt-4o',
            messages: [
                { role: 'user', content: 'What framework do we use for the proxy?' }
            ],
            stream: false
        };

        const res = await app.request('/v1/chat/completions', {
            method: 'POST',
            body: JSON.stringify(payload),
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer test-master-key`,
                'X-CR-Project': 'e2e-project'
            }
        });

        const text = await res.text();
        if (res.headers.get('x-cr-mode') !== 'active') {
            throw new Error(`MODE FAILED. Status: ${res.status}. Text: ${text}. Headers: ${JSON.stringify(Object.fromEntries(res.headers))}`);
        }

        const data = JSON.parse(text) as any;
        expect(res.status).toBe(200);
        expect(data.choices[0].message.content).toBe('This is a mocked response.');

        // 2. Validate Custom Headers were appended by proxy
        expect(res.headers.get('x-cr-mode')).toBe('active');
        expect(Number(res.headers.get('x-cr-memories-injected'))).toBeGreaterThan(0);

        // 3. Validate Upstream Request Modification (Injection)
        expect(capturedUpstreamRequest).toBeTruthy();

        // The last message should still be the user's prompt
        const sentMessages = capturedUpstreamRequest.messages;
        expect(sentMessages[sentMessages.length - 1].content).toBe('What framework do we use for the proxy?');

        // Find if any system prompt or injected text contains our memory
        const stringifiedSentMessages = JSON.stringify(sentMessages);
        expect(stringifiedSentMessages).toContain('The system architecture uses Bun and Hono');
    });

});
