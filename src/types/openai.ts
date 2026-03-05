import { z } from 'zod';

const contentPartSchema = z.object({
    type: z.string(),
}).passthrough();

const toolCallSchema = z.object({
    id: z.string(),
    type: z.literal('function'),
    function: z.object({
        name: z.string(),
        arguments: z.string(),
    }),
});

const functionCallSchema = z.object({
    name: z.string(),
    arguments: z.string(),
});

const messageSchema = z.object({
    role: z.enum(['system', 'user', 'assistant', 'tool', 'function']),
    content: z.union([z.string(), z.null(), z.array(contentPartSchema)]).optional(),
    name: z.string().optional(),
    tool_calls: z.array(toolCallSchema).optional(),
    tool_call_id: z.string().optional(),
    function_call: functionCallSchema.optional(),
});

const toolSchema = z.object({
    type: z.literal('function'),
    function: z.object({
        name: z.string(),
        description: z.string().optional(),
        parameters: z.record(z.unknown()).optional(),
    }),
});

const toolChoiceSchema = z.union([
    z.enum(['auto', 'none', 'required']),
    z.object({
        type: z.literal('function'),
        function: z.object({ name: z.string() }),
    }),
]);

const responseFormatSchema = z.union([
    z.object({ type: z.enum(['text', 'json_object']) }),
    z.object({
        type: z.literal('json_schema'),
        json_schema: z.object({
            name: z.string(),
            strict: z.boolean().optional(),
            schema: z.record(z.unknown()).optional(),
        }),
    }),
]);

const streamOptionsSchema = z.object({
    include_usage: z.boolean().optional(),
});

export const chatCompletionRequestSchema = z.object({
    model: z.string().min(1, 'model is required'),
    messages: z
        .array(messageSchema)
        .min(1, 'messages must contain at least one message'),
    stream: z.boolean().optional().default(true),
    temperature: z.number().min(0).max(2).optional(),
    top_p: z.number().min(0).max(1).optional(),
    n: z.number().int().positive().optional(),
    max_tokens: z.number().int().positive().optional(),
    max_completion_tokens: z.number().int().positive().optional(),
    presence_penalty: z.number().min(-2).max(2).optional(),
    frequency_penalty: z.number().min(-2).max(2).optional(),
    stop: z.union([z.string(), z.array(z.string())]).optional(),
    tools: z.array(toolSchema).optional(),
    tool_choice: toolChoiceSchema.optional(),
    response_format: responseFormatSchema.optional(),
    seed: z.number().int().optional(),
    user: z.string().optional(),
    logprobs: z.boolean().optional(),
    top_logprobs: z.number().int().min(0).max(20).optional(),
    stream_options: streamOptionsSchema.optional(),
}).passthrough();

export type ChatCompletionRequest = z.infer<typeof chatCompletionRequestSchema>;
