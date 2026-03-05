import { encoding_for_model, type TiktokenModel } from 'tiktoken';
import { logger } from '../observability/logger';

const encoders = new Map<string, ReturnType<typeof encoding_for_model>>();

function getEncoder(modelName?: string) {
    let safeModel: TiktokenModel = 'gpt-4o';
    if (modelName) {
        if (modelName.includes('gpt-4.5') || modelName.includes('gpt-4.1-nano')) {
            safeModel = 'gpt-4o';
        } else if (modelName.includes('claude')) {
            safeModel = 'gpt-4';
        } else if (modelName.includes('gemini')) {
            safeModel = 'gpt-4';
        } else {
            safeModel = (modelName as TiktokenModel) || 'gpt-4o';
        }
    }

    if (!encoders.has(safeModel)) {
        try {
            encoders.set(safeModel, encoding_for_model(safeModel));
        } catch (e) {
            encoders.set(safeModel, encoding_for_model('gpt-4o'));
        }
    }
    return encoders.get(safeModel)!;
}

export function countTokens(text: string, model?: string): number {
    if (!text) return 0;
    return getEncoder(model).encode(text).length;
}

export function hasCodeBlock(text: string): boolean {
    return /```[\s\S]*?```/.test(text);
}

export function calculateDynamicBudget(promptText: string, model?: string): number {
    const MIN_BUDGET = 500;
    const MAX_BUDGET = 8000;

    let totalContextWindow = 120_000;
    if (model?.includes('claude-3') || model?.includes('gpt-4-turbo') || model?.includes('gpt-4o')) {
        totalContextWindow = 128_000;
    } else if (model?.includes('gemini-1.5')) {
        totalContextWindow = 1_000_000;
    }

    const promptTokens = countTokens(promptText, model);

    const availableSpace = totalContextWindow - promptTokens - 4000;

    if (availableSpace <= 0) {
        logger.warn('context', 'prompt_exceeds_window', { promptTokens, model });
        return MIN_BUDGET;
    }

    const budget = Math.max(MIN_BUDGET, Math.min(MAX_BUDGET, availableSpace));
    return budget;
}
