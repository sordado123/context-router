import { countTokens } from '../context/token-counter';

export interface Chunk {
    content: string;
    tokenCount: number;
    isCodeBlock: boolean;
    index: number;
}

const MAX_CHUNK_TOKENS = 512;
const OVERLAP_TOKENS = 64;

export function chunkContent(content: string): Chunk[] {
    const chunks: Chunk[] = [];
    let index = 0;

    const codeBlockRegex = /```[\s\S]*?```/g;
    let lastEnd = 0;
    let match: RegExpExecArray | null;

    while ((match = codeBlockRegex.exec(content)) !== null) {
        const proseBefore = content.slice(lastEnd, match.index).trim();
        if (proseBefore) {
            const proseChunks = chunkProse(proseBefore, index);
            chunks.push(...proseChunks);
            index += proseChunks.length;
        }

        const codeContent = match[0];
        chunks.push({
            content: codeContent,
            tokenCount: countTokens(codeContent),
            isCodeBlock: true,
            index: index++,
        });

        lastEnd = match.index + match[0].length;
    }

    const remaining = content.slice(lastEnd).trim();
    if (remaining) {
        const proseChunks = chunkProse(remaining, index);
        chunks.push(...proseChunks);
    }

    return chunks;
}

function chunkProse(text: string, startIndex: number): Chunk[] {
    const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim().length > 0);
    const chunks: Chunk[] = [];
    let index = startIndex;
    let currentChunk = '';

    for (const para of paragraphs) {
        const combined = currentChunk ? `${currentChunk}\n\n${para}` : para;
        const tokens = countTokens(combined);

        if (tokens <= MAX_CHUNK_TOKENS) {
            currentChunk = combined;
        } else if (currentChunk) {
            chunks.push({
                content: currentChunk,
                tokenCount: countTokens(currentChunk),
                isCodeBlock: false,
                index: index++,
            });

            if (countTokens(para) > MAX_CHUNK_TOKENS) {
                const windowChunks = slidingWindow(para, index);
                chunks.push(...windowChunks);
                index += windowChunks.length;
                currentChunk = '';
            } else {
                currentChunk = para;
            }
        } else {
            const windowChunks = slidingWindow(para, index);
            chunks.push(...windowChunks);
            index += windowChunks.length;
        }
    }

    if (currentChunk) {
        chunks.push({
            content: currentChunk,
            tokenCount: countTokens(currentChunk),
            isCodeBlock: false,
            index: index++,
        });
    }

    return chunks;
}

function slidingWindow(text: string, startIndex: number): Chunk[] {
    const words = text.split(/\s+/);
    const chunks: Chunk[] = [];
    let index = startIndex;
    let start = 0;

    while (start < words.length) {
        let end = start;
        let chunk = '';

        while (end < words.length) {
            const candidate = words.slice(start, end + 1).join(' ');
            if (countTokens(candidate) > MAX_CHUNK_TOKENS && end > start) break;
            chunk = candidate;
            end++;
        }

        if (chunk) {
            chunks.push({
                content: chunk,
                tokenCount: countTokens(chunk),
                isCodeBlock: false,
                index: index++,
            });
        }

        const windowWords = end - start;
        const overlapWords = Math.max(1, Math.floor(windowWords * (OVERLAP_TOKENS / MAX_CHUNK_TOKENS)));
        start = end - overlapWords;

        if (start <= (end - windowWords)) {
            start = end;
        }
    }

    return chunks;
}
