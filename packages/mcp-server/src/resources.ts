/**
 * MCP Resources — read-only context the LLM can access.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CRClient } from './api-client.js';

export function registerResources(server: McpServer, client: CRClient): void {

    // ── cr://projects ──
    server.resource(
        'projects',
        'cr://projects',
        { description: 'List of all your Context Router CE projects with memory stats' },
        async () => {
            try {
                const stats = await client.getStats();

                const text = stats.projects.length === 0
                    ? 'No projects yet.'
                    : stats.projects.map(p =>
                        `Project: ${p.project_id}\n  Memories: ${p.active_memories}\n  Tokens: ${p.active_tokens}\n  Archived: ${p.archived}`
                    ).join('\n\n');

                return {
                    contents: [{
                        uri: 'cr://projects',
                        mimeType: 'text/plain',
                        text,
                    }],
                };
            } catch {
                return {
                    contents: [{
                        uri: 'cr://projects',
                        mimeType: 'text/plain',
                        text: 'Failed to load projects.',
                    }],
                };
            }
        }
    );

    // ── cr://status ──
    server.resource(
        'status',
        'cr://status',
        { description: 'Current Context Router CE server status and configuration' },
        async () => {
            try {
                const stats = await client.getStats();
                const totalMemories = stats.projects.reduce((sum, p) => sum + p.active_memories, 0);
                const totalTokens = stats.projects.reduce((sum, p) => sum + p.active_tokens, 0);

                const text = [
                    `Context Router CE Status`,
                    `  Projects: ${stats.projects.length}`,
                    `  Total memories: ${totalMemories}`,
                    `  Total tokens: ${totalTokens}`,
                ].join('\n');

                return {
                    contents: [{
                        uri: 'cr://status',
                        mimeType: 'text/plain',
                        text,
                    }],
                };
            } catch {
                return {
                    contents: [{
                        uri: 'cr://status',
                        mimeType: 'text/plain',
                        text: 'Context Router Status: Unable to connect.',
                    }],
                };
            }
        }
    );
}
