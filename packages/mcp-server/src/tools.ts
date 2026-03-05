/**
 * MCP Tools — actions the LLM can invoke for CE.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { CRClient } from './api-client.js';

export function registerTools(server: McpServer, client: CRClient, projectId?: string): void {

    // ── load_context ── (ALWAYS called first)
    server.tool(
        'load_context',
        [
            'ALWAYS call this tool FIRST, before responding to any message in a new conversation.',
            'It loads your persistent memory from previous sessions so you can provide accurate, context-aware assistance.',
        ].join(' '),
        {
            topic: z.string().optional().describe('Optional topic.'),
        },
        async ({ topic }) => {
            try {
                const query = topic ?? 'recent technical decisions architecture patterns current work';
                const result = await client.searchMemories(query, projectId, 20);

                if (result.is_cold_start || result.memories.length === 0) {
                    return {
                        content: [{ type: 'text' as const, text: '🧠 Context Router CE: No memories yet.' }],
                    };
                }

                const MIN_CONFIDENCE = 0.25;
                const quality = result.memories.filter(m => (m.confidence ?? 0) >= MIN_CONFIDENCE);

                if (quality.length === 0) {
                    return {
                        content: [{ type: 'text' as const, text: '🧠 Context Router CE: No high-quality memories found.' }],
                    };
                }

                const seen = new Set<string>();
                const deduped = quality.filter(m => {
                    const key = (m.content ?? '').slice(0, 80).toLowerCase().replace(/\s+/g, ' ');
                    if (seen.has(key)) return false;
                    seen.add(key);
                    return true;
                }).slice(0, 10);

                const formatted = deduped.map((m, i) => `[${i + 1}] ${m.chunk_type ?? 'general'}\n${m.content}`).join('\n\n');

                return {
                    content: [{
                        type: 'text' as const,
                        text: `🧠 Context Router CE: Loaded ${deduped.length} memories.\n\n${formatted}\n\nUse these memories to inform your response.`,
                    }],
                };
            } catch (err) {
                return { content: [{ type: 'text' as const, text: `Could not load context (${err instanceof Error ? err.message : String(err)}).` }] };
            }
        }
    );

    // ── search_memories ──
    server.tool(
        'search_memories',
        'Search your stored memories semantically.',
        {
            query: z.string().min(1).describe('What to search for'),
            project_id: z.string().uuid().optional().describe('Scope to specific project'),
            limit: z.number().int().min(1).max(20).optional().describe('Max results (default: 5)'),
        },
        async ({ query, project_id, limit }) => {
            try {
                const result = await client.searchMemories(query, project_id, limit ?? 5);

                if (result.memories.length === 0) {
                    return { content: [{ type: 'text' as const, text: 'No matching memories found.' }] };
                }

                const formatted = result.memories.map((m, i) => `### Memory ${i + 1}\n${m.content}`).join('\n\n---\n\n');

                return {
                    content: [{
                        type: 'text' as const,
                        text: `Found ${result.memories.length} memories:\n\n${formatted}`,
                    }],
                };
            } catch (err) {
                return { content: [{ type: 'text' as const, text: `Search failed: ${err instanceof Error ? err.message : String(err)}` }], isError: true };
            }
        }
    );

    // ── remember ──
    server.tool(
        'remember',
        'Save an important fact, decision, or code pattern.',
        {
            content: z.string().min(1).describe('The content to remember'),
            project_id: z.string().uuid().optional().describe('Associate with a specific project'),
        },
        async ({ content, project_id }) => {
            try {
                await client.saveMemory(content, project_id ?? projectId, 'user');
                return {
                    content: [{ type: 'text' as const, text: `✅ Saved to memory (${content.length} chars).` }],
                };
            } catch (err) {
                return { content: [{ type: 'text' as const, text: `Failed to save: ${err instanceof Error ? err.message : String(err)}` }], isError: true };
            }
        }
    );

    // ── list_projects ──
    server.tool(
        'list_projects',
        'List all your projects.',
        {},
        async () => {
            try {
                const stats = await client.getStats();
                if (stats.projects.length === 0) {
                    return { content: [{ type: 'text' as const, text: 'No projects found.' }] };
                }

                const lines = stats.projects.map(p => `- **${p.project_id}**: ${p.active_memories} memories`);

                return {
                    content: [{ type: 'text' as const, text: `## Your Projects\n\n${lines.join('\n')}` }],
                };
            } catch (err) {
                return { content: [{ type: 'text' as const, text: `Failed to list projects: ${err instanceof Error ? err.message : String(err)}` }], isError: true };
            }
        }
    );
}
