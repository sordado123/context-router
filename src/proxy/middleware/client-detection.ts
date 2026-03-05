import { createMiddleware } from 'hono/factory';
import type { RouterVariables } from '../../types/context';

/**
 * Detect IDE/client from User-Agent header for the Community Edition.
 *
 * Why User-Agent and not a custom header?
 * User-Agent exists in ALL requests without any client-side configuration.
 *
 * client_id is metadata only — never used as a filter.
 * Used for: re-ranking boost, dashboard visibility, analytics.
 */
export const clientDetectionMiddleware = createMiddleware<{ Variables: RouterVariables }>(
    async (c, next) => {
        const ua = (c.req.header('User-Agent') ?? '').toLowerCase();

        let clientId = 'api';

        if (ua.includes('cursor')) clientId = 'cursor';
        else if (ua.includes('continue')) clientId = 'continue';
        else if (ua.includes('cline')) clientId = 'cline';
        else if (ua.includes('github-copilot')) clientId = 'copilot';
        else if (ua.includes('aider')) clientId = 'aider';
        else if (ua.includes('cr-ext')) clientId = 'chrome-extension';
        else if (ua.includes('codex')) clientId = 'codex-cli';
        else if (ua.includes('python')) clientId = 'python';

        c.set('clientId', clientId);
        await next();
    }
);
