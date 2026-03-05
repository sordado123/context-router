import { z } from 'zod';

const logLevelSchema = z.enum(['debug', 'info', 'warn', 'error']);

const envSchema = z.object({
    // -- CE Auth --
    CR_MASTER_KEY: z
        .string()
        .min(1, 'CR_MASTER_KEY is required for Community Edition proxy authentication'),

    // -- Supabase/PostgreSQL --
    DATABASE_URL: z
        .string()
        .min(1, 'DATABASE_URL is required'),

    // -- Voyage AI --
    VOYAGE_AI_API_KEY: z
        .string()
        .min(1, 'VOYAGE_AI_API_KEY is required'),
    VOYAGE_AI_MODEL: z
        .string()
        .default('voyage-4-lite'),

    // -- Upstream LLM --
    UPSTREAM_LLM_BASE_URL: z
        .string()
        .url('UPSTREAM_LLM_BASE_URL must be a valid URL')
        .default('https://api.openai.com/v1'),
    UPSTREAM_LLM_API_KEY: z
        .string()
        .optional(),

    // -- Enrichment (for chunk intelligence) --
    ENRICHMENT_ENABLED: z
        .boolean()
        .default(true),
    ENRICHMENT_MODEL: z
        .string()
        .default('gpt-4o-mini'),
    ENRICHMENT_BATCH_SIZE: z
        .number()
        .int()
        .default(10),
    ENRICHMENT_BATCH_DELAY_MS: z
        .number()
        .int()
        .default(0),
    ENRICHMENT_API_BASE_URL: z
        .string()
        .optional(),
    ENRICHMENT_API_KEY: z
        .string()
        .optional(),

    // -- Server --
    PORT: z
        .string()
        .transform(Number)
        .pipe(z.number().int().min(1).max(65535))
        .default('3700'),
    NODE_ENV: z
        .enum(['development', 'production', 'test'])
        .default('development'),
    LOG_LEVEL: logLevelSchema.default('info'),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
    const result = envSchema.safeParse(process.env);

    if (!result.success) {
        const formatted = result.error.issues
            .map((issue) => `  ✗ ${issue.path.join('.')}: ${issue.message}`)
            .join('\n');

        console.error(
            JSON.stringify({
                level: 'error',
                component: 'config',
                event: 'env_validation_failed',
                error: `Invalid environment variables for Context Router CE:\n${formatted}`,
            })
        );

        process.exit(1);
    }

    return result.data;
}

export const env: Env = loadEnv();
