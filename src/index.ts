import { env } from './config/env';
import { app } from './proxy/app';
import { logger } from './observability/logger';
import { closeSql } from './cache/database';

const server = Bun.serve({
    fetch: app.fetch,
    port: env.PORT,
});

logger.info('proxy', 'server_started', {
    latency_ms: 0,
    mode: 'active',
    port: env.PORT,
    environment: env.NODE_ENV,
} as Record<string, unknown>);

if (env.NODE_ENV !== 'production') {
    console.log('');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('  🚀 Context Router Community Edition (CE)');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`  ❤️  Health:   http://localhost:${server.port}/health`);
    console.log(`  📡 API:      http://localhost:${server.port}/v1/chat/completions`);
    console.log(`  🐘 Supabase: Local Postgres Context`);
    console.log(`  🔐 Auth:     CR_MASTER_KEY configuration active`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('');
}

// Graceful shutdown — close postgres.js pool
const shutdown = async () => {
    logger.info('proxy', 'shutting_down');
    await closeSql();
    process.exit(0);
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
