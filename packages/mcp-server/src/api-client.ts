export interface CRMemory {
    id: string;
    content: string;
    chunk_type?: string;
    client_id?: string;
    confidence?: number;
    source?: string;
    created_at?: string;
}

export interface SearchResult {
    memories: CRMemory[];
    total_tokens: number;
    is_cold_start: boolean;
    message?: string;
}

export interface ProjectStats {
    project_id: string;
    active_memories: number;
    active_tokens: number;
    archived: number;
}

export interface StatsResult {
    organization_id: string;
    projects: ProjectStats[];
}

export class CRClient {
    private baseUrl: string;
    private apiKey: string;

    constructor(baseUrl: string, apiKey: string) {
        this.baseUrl = baseUrl.replace(/\/+$/, '');
        this.apiKey = apiKey;
    }

    private async request<T>(path: string, options: RequestInit = {}): Promise<T> {
        const url = `${this.baseUrl}${path}`;
        const res = await fetch(url, {
            ...options,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${this.apiKey}`,
                ...options.headers,
            },
        });

        if (!res.ok) {
            const body = await res.text().catch(() => '');
            throw new Error(`Context Router API error ${res.status}: ${body}`);
        }

        return res.json() as Promise<T>;
    }

    async searchMemories(query: string, projectId?: string, limit?: number): Promise<SearchResult> {
        return this.request<SearchResult>('/api/memory/query', {
            method: 'POST',
            body: JSON.stringify({
                query,
                project_id: projectId,
                limit: limit ?? 10,
            }),
        });
    }

    async saveMemory(content: string, projectId?: string, source?: string): Promise<{ status: string }> {
        return this.request<{ status: string }>('/api/memory/save', {
            method: 'POST',
            body: JSON.stringify({
                content,
                project_id: projectId,
                source: source ?? 'metadata',
            }),
        });
    }

    async getStats(): Promise<StatsResult> {
        return this.request<StatsResult>('/api/memory/stats');
    }

    async deleteMemory(memoryId: string): Promise<void> {
        await this.request(`/api/memory/${memoryId}`, { method: 'DELETE' });
    }
}
