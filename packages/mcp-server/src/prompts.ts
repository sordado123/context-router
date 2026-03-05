import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { CRClient } from './api-client.js';

export function registerPrompts(server: McpServer, client: CRClient): void {

    server.prompt(
        'restore_context',
        {
            project_id: z.string().uuid().optional().describe('Project ID to load context from'),
        },
        async (args) => {
            const project_id = args?.project_id;
            const stats = await client.getStats();
            const project = stats.projects.find(p => p.project_id === project_id)
                ?? stats.projects[0];

            if (!project) {
                return {
                    messages: [
                        {
                            role: 'assistant',
                            content: {
                                type: 'text',
                                text: "No memories found. I'm ready to start learning from this session.",
                            },
                        },
                    ],
                };
            }

            const result = await client.searchMemories('context restore', project.project_id, 10);

            const memoryText = result.memories.map(m =>
                `[MEMORY:${m.id} (${m.created_at})]\n${m.content}`
            ).join('\n\n');

            return {
                messages: [
                    {
                        role: 'user',
                        content: {
                            type: 'text',
                            text: `Restore context for project ${project.project_id}`,
                        },
                    },
                    {
                        role: 'assistant',
                        content: {
                            type: 'text',
                            text: `I've retrieved the following context from Context Router CE:\n\n${memoryText}\n\nI am ready to continue our work.`,
                        },
                    },
                ],
            };
        }
    );
}
