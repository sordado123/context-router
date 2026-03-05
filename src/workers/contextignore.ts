import { resolve, relative } from 'path';

let _patterns: string[] | null = null;
let _loadPromise: Promise<string[]> | null = null;

async function loadPatterns(): Promise<string[]> {
    if (_patterns !== null) return _patterns;
    if (_loadPromise) return _loadPromise;

    _loadPromise = (async () => {
        const paths = [
            resolve(process.cwd(), '.contextignore'),
            resolve(process.cwd(), '.context', '.contextignore'),
        ];

        for (const p of paths) {
            const file = Bun.file(p);
            if (await file.exists()) {
                const content = await file.text();
                _patterns = content
                    .split('\n')
                    .map((line) => line.trim())
                    .filter((line) => line && !line.startsWith('#'));
                return _patterns;
            }
        }

        _patterns = [];
        return _patterns;
    })();

    return _loadPromise;
}

export async function shouldIgnoreContent(content: string): Promise<boolean> {
    const patterns = await loadPatterns();
    if (patterns.length === 0) return false;

    const pathRegex = /(?:^|\s)((?:\/|\.\/|\.\.\/|[a-zA-Z]:\\)[\w\-./\\]+\.\w+)/gm;
    const matches = content.match(pathRegex);
    if (!matches) return false;

    for (const match of matches) {
        const filePath = match.trim();
        const rel = relative(process.cwd(), resolve(process.cwd(), filePath));

        for (const pattern of patterns) {
            if (matchPattern(rel, pattern)) return true;
        }
    }

    return false;
}

function matchPattern(filePath: string, pattern: string): boolean {
    const normalized = filePath.replace(/\\/g, '/');
    const normalizedPattern = pattern.replace(/\\/g, '/');

    if (normalizedPattern.startsWith('*')) {
        const suffix = normalizedPattern.slice(1);
        if (normalized.endsWith(suffix)) return true;
    }

    if (normalizedPattern.endsWith('/')) {
        const dir = normalizedPattern.slice(0, -1);
        if (normalized.startsWith(dir + '/') || normalized === dir) return true;
    }

    if (normalizedPattern.includes('**')) {
        const parts = normalizedPattern.split('**');
        if (parts.length === 2) {
            const [prefix, suffix] = parts;
            const prefixOk = !prefix || normalized.startsWith(prefix!);
            const suffixOk = !suffix || normalized.endsWith(suffix!);
            if (prefixOk && suffixOk) return true;
        }
    }

    return normalized === normalizedPattern;
}

export function resetPatternCache(): void {
    _patterns = null;
}
