import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { cors } from 'hono/cors';
import type { RouterVariables } from '../types/context';
import { authMiddleware } from './middleware/auth';
import { clientDetectionMiddleware } from './middleware/client-detection';
import { projectIdMiddleware } from './middleware/project-id';
import { health } from './routes/health';
import { completions } from './routes/completions';
import { memory } from './routes/memory';

const app = new Hono<{ Variables: RouterVariables }>();

// CORS — required for external MCPs and extensions connecting to local CE
app.use('*', cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-CR-Project-Id', 'X-CR-Project'],
    exposeHeaders: ['X-CR-Latency-Ms', 'X-CR-Mode', 'X-CR-Memories-Injected'],
    maxAge: 86400,
}));

// Timing middleware — always first
const timingMiddleware = createMiddleware<{ Variables: RouterVariables }>(
    async (c, next) => {
        c.set('requestId', crypto.randomUUID());
        c.set('startTime', Date.now());
        c.set('mode', 'active');
        c.set('cacheHit', false);
        c.set('memoriesInjected', 0);
        c.set('clientId', 'mcp');
        c.set('hasMarker', false);
        await next();
        c.header('X-CR-Request-Id', c.get('requestId'));
    }
);

// Health check route — no auth required
app.route('/', health);

// API routes — full middleware chain
const api = new Hono<{ Variables: RouterVariables }>();

/**
 * Body cache middleware — MUST be first in chain.
 * Enforces 1MB size limit.
 */
const MAX_BODY_SIZE = 1 * 1024 * 1024; // 1MB

const bodyCacheMiddleware = createMiddleware<{ Variables: RouterVariables }>(
    async (c, next) => {
        try {
            const contentLength = parseInt(c.req.header('Content-Length') ?? '0', 10);
            if (contentLength > MAX_BODY_SIZE) {
                return c.json(
                    { error: { message: `Request body too large (max ${MAX_BODY_SIZE / 1024}KB)`, type: 'invalid_request_error' } },
                    413
                );
            }

            const body = await c.req.json();

            const serialized = JSON.stringify(body);
            if (serialized.length > MAX_BODY_SIZE) {
                return c.json(
                    { error: { message: `Request body too large (max ${MAX_BODY_SIZE / 1024}KB)`, type: 'invalid_request_error' } },
                    413
                );
            }

            c.set('cachedBody', body);
        } catch {
            c.set('cachedBody', null);
        }
        await next();
    }
);

api.use('*', bodyCacheMiddleware);
api.use('*', timingMiddleware);
api.use('*', authMiddleware);
api.use('*', clientDetectionMiddleware);
api.use('*', projectIdMiddleware);

api.route('/', completions);
api.route('/api/memory', memory);

app.route('/', api);

export { app };
