import { logger } from '../../observability/logger';

type ModelFamily =
    | 'gpt5'
    | 'gpt4_1'
    | 'gpt4'
    | 'gpt35'
    | 'o_series'
    | 'codex'
    | 'claude'
    | 'gemini'
    | 'deepseek'
    | 'other';

function detectModelFamily(model: string): ModelFamily {
    const m = model.toLowerCase();

    if (m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4')) return 'o_series';
    if (m.startsWith('gpt-5')) return 'gpt5';
    if (m.startsWith('gpt-4.1')) return 'gpt4_1';
    if (m.startsWith('gpt-4')) return 'gpt4';
    if (m.startsWith('gpt-3.5')) return 'gpt35';
    if (m.startsWith('codex')) return 'codex';
    if (m.startsWith('claude')) return 'claude';
    if (m.startsWith('gemini')) return 'gemini';
    if (m.startsWith('deepseek')) return 'deepseek';

    return 'other';
}

const BASE_ALLOWED_PARAMS = new Set([
    'model',
    'messages',
    'stream',
    'temperature',
    'top_p',
    'n',
    'presence_penalty',
    'frequency_penalty',
    'logit_bias',
    'stop',
    'max_tokens',
    'max_completion_tokens',
    'tools',
    'tool_choice',
    'parallel_tool_calls',
    'response_format',
    'reasoning_effort',
    'seed',
    'user',
    'store',
    'metadata',
    'service_tier',
    'logprobs',
    'top_logprobs',
    'stream_options',
    'prediction',
]);

const REQUIRES_MAX_COMPLETION_TOKENS: Set<ModelFamily> = new Set([
    'gpt5',
    'gpt4_1',
    'o_series',
    'codex',
]);

const NO_TEMPERATURE: Set<ModelFamily> = new Set([
    'o_series',
]);

const SUPPORTS_REASONING_EFFORT: Set<ModelFamily> = new Set([
    'o_series',
    'gpt5',
]);

const ALLOWED_MESSAGE_FIELDS = new Set([
    'role',
    'content',
    'name',
    'tool_calls',
    'tool_call_id',
    'function_call',
    'refusal',
    'audio',
]);

function sanitizeMessage(msg: Record<string, unknown>): Record<string, unknown> {
    const clean: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(msg)) {
        if (ALLOWED_MESSAGE_FIELDS.has(key)) {
            clean[key] = value;
        }
    }
    return clean;
}

export function sanitizeForUpstream(
    body: Record<string, unknown>,
    projectId?: string,
): Record<string, unknown> {
    const model = typeof body.model === 'string' ? body.model : '';
    const family = detectModelFamily(model);

    const clean: Record<string, unknown> = {};
    const stripped: string[] = [];
    const transformed: string[] = [];

    for (const [key, value] of Object.entries(body)) {
        if (BASE_ALLOWED_PARAMS.has(key)) {
            clean[key] = value;
        } else {
            stripped.push(key);
        }
    }

    if (REQUIRES_MAX_COMPLETION_TOKENS.has(family)) {
        if (clean.max_tokens !== undefined && clean.max_completion_tokens === undefined) {
            clean.max_completion_tokens = clean.max_tokens;
            delete clean.max_tokens;
            transformed.push('max_tokens→max_completion_tokens');
        } else if (clean.max_tokens !== undefined && clean.max_completion_tokens !== undefined) {
            delete clean.max_tokens;
            transformed.push('dropped duplicate max_tokens');
        }
    }

    if (NO_TEMPERATURE.has(family)) {
        if (clean.temperature !== undefined) {
            delete clean.temperature;
            transformed.push('removed temperature (o-series)');
        }
        if (clean.top_p !== undefined) {
            delete clean.top_p;
            transformed.push('removed top_p (o-series)');
        }
    }

    if (!SUPPORTS_REASONING_EFFORT.has(family) && clean.reasoning_effort !== undefined) {
        delete clean.reasoning_effort;
        transformed.push('removed reasoning_effort');
    }

    if (Array.isArray(clean.messages)) {
        clean.messages = (clean.messages as Record<string, unknown>[]).map(sanitizeMessage);
    }

    if (stripped.length > 0 || transformed.length > 0) {
        logger.info('proxy', 'request_sanitized', {
            project_id: projectId,
            model,
            model_family: family,
            stripped_fields: stripped.length > 0 ? stripped.join(', ') : undefined,
            transforms: transformed.length > 0 ? transformed.join(', ') : undefined,
        } as Record<string, unknown>);
    }

    return clean;
}
