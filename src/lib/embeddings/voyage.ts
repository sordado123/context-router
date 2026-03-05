import { env } from '../../config/env';
import { logger } from '../../observability/logger';

/**
 * Call Voyage AI API for binary embeddings in the Community Edition.
 * Synchronous fetch, no Redis caching needed for single-player.
 */
const MAX_RETRIES = 3;
const BASE_DELAY_MS = 1000;

export async function getEmbedding(content: string): Promise<string | null> {
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        try {
            const baseUrl = process.env.VOYAGE_AI_BASE_URL || 'https://api.voyageai.com/v1/embeddings';
            const response = await fetch(baseUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${env.VOYAGE_AI_API_KEY}`,
                },
                body: JSON.stringify({
                    model: env.VOYAGE_AI_MODEL,
                    input: [content],
                    output_dtype: 'ubinary',
                    output_dimension: 1024,
                }),
            });

            // Success
            if (response.ok) {
                const data = (await response.json()) as {
                    data: Array<{ embedding: number[] }>;
                };

                return data.data.map((item) =>
                    item.embedding
                        .map((byte) => byte.toString(2).padStart(8, '0'))
                        .join('')
                )[0]!;
            }

            // Retryable: 429 (rate limit) or 5xx (server error)
            if ((response.status === 429 || response.status >= 500) && attempt < MAX_RETRIES) {
                const retryAfter = response.headers.get('retry-after');
                const delayMs = retryAfter
                    ? parseInt(retryAfter, 10) * 1000
                    : BASE_DELAY_MS * Math.pow(3, attempt); // 1s, 3s, 9s

                logger.warn('voyage', 'api_retry', {
                    status: response.status,
                    attempt: attempt + 1,
                    delay_ms: delayMs,
                } as Record<string, unknown>);

                await Bun.sleep(delayMs);
                continue;
            }

            // Non-retryable error
            const errorText = await response.text().catch(() => 'Unknown');
            logger.error('voyage', 'api_error', {
                error: `HTTP ${response.status}: ${errorText}`,
            } as Record<string, unknown>);
            return null;
        } catch (err) {
            // Network error — retry if attempts left
            if (attempt < MAX_RETRIES) {
                const delayMs = BASE_DELAY_MS * Math.pow(3, attempt);
                logger.warn('voyage', 'api_network_retry', {
                    attempt: attempt + 1,
                    delay_ms: delayMs,
                    error: err instanceof Error ? err.message : String(err),
                } as Record<string, unknown>);
                await Bun.sleep(delayMs);
                continue;
            }

            logger.error('voyage', 'api_failed', {
                error: err instanceof Error ? err.message : String(err),
            });
            return null;
        }
    }

    return null;
}
