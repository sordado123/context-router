import { Context, Next } from 'hono';
import { env } from '../../config/env';

export async function authMiddleware(c: Context, next: Next) {
    const authHeader = c.req.header('Authorization');
    const masterKey = env.CR_MASTER_KEY;

    if (!masterKey) {
        console.warn('⚠️ CR_MASTER_KEY is not set in environment! Proxy is rejecting all requests.');
        return c.json({ error: { message: 'Server configuration error: CR_MASTER_KEY not set.', type: 'auth_error' } }, 401);
    }

    if (!authHeader) {
        return c.json({ error: { message: 'Missing Authorization header', type: 'auth_error' } }, 401);
    }

    const token = authHeader.replace(/^Bearer\s+/i, '').trim();

    if (token !== masterKey) {
        return c.json({ error: { message: 'Invalid master key', type: 'auth_error' } }, 401);
    }

    await next();
}
