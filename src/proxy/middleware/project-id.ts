import { createMiddleware } from 'hono/factory';
import type { RouterVariables } from '../../types/context';

/**
 * Project identification middleware — Community Edition (CE)
 * Single-player mode relies purely on the HTTP header provided by the MCP server.
 * No Redis caching, no DB lookups, no composite orgId mapping needed.
 */
export const projectIdMiddleware = createMiddleware<{ Variables: RouterVariables }>(
    async (c, next) => {
        // In CE, we expect the MCP server or extension to send this header.
        const headerId = c.req.header('X-CR-Project');

        // If no header is provided, fallback to a single 'default' workspace.
        const projectId = headerId ? headerId.trim() : 'default';

        c.set('projectId', projectId);

        await next();
    }
);
