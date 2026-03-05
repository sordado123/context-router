export interface RouterVariables {
    /**
     * The stable project identifier resolved for the current request.
     * In CE, this is just a string provided by the client, defaulting to "default".
     */
    projectId: string;

    /**
     * Cached JSON body for read-once mechanics.
     */
    cachedBody?: any;

    /**
     * Client identifier (e.g., 'cursor', 'cline'). 
     * Extracted from User-Agent for analytics/boosting purposes.
     */
    clientId?: string;

    /**
     * Tracing variables for Observability
     */
    requestId?: string;
    startTime?: number;
    mode?: 'active' | 'degraded' | 'passthrough';
    cacheHit?: boolean;
    memoriesInjected?: number;
    hasMarker?: boolean;
}
