import postgres from 'postgres';
import { env } from '../config/env';
import { logger } from '../observability/logger';

let sqlClient: postgres.Sql | null = null;

/**
 * postgres.js client for direct DB operations.
 * Community Edition: Uses a direct PostgreSQL connection without Supavisor/pooling complexities.
 *
 * Use for:
 * - search_memories (HNSW binary search)
 * - upsertMemory (memory ingestion)
 */
export function getSql(): postgres.Sql {
    if (!sqlClient) {
        // CE connects directly to the local Postgres instance by default
        sqlClient = postgres(env.DATABASE_URL, {
            max: 5,
            idle_timeout: 20,
            connect_timeout: 10,
            ssl: env.DATABASE_URL.includes('localhost') || env.DATABASE_URL.includes('127.0.0.1') ? false : 'require',
            onnotice: () => { },
        });

        logger.info('cache', 'database_client_initialized', {
            mode: 'direct_connection_ce',
        } as Record<string, unknown>);
    }

    return sqlClient;
}

/** Graceful shutdown — call on SIGTERM/SIGINT. */
export async function closeSql(): Promise<void> {
    if (sqlClient) {
        await sqlClient.end();
        sqlClient = null;
    }
}
