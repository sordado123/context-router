import { env } from '../config/env';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LOG_PRIORITY: Record<LogLevel, number> = {
    debug: 0,
    info: 1,
    warn: 2,
    error: 3,
};

interface LogEntry {
    level: LogLevel;
    component: string;
    event: string;
    project_id?: string;
    latency_ms?: number;
    tokens_injected?: number;
    memories_count?: number;
    mode?: string;
    error?: string;
    [key: string]: unknown;
}

function shouldLog(level: LogLevel): boolean {
    return LOG_PRIORITY[level] >= LOG_PRIORITY[env.LOG_LEVEL];
}

function log(entry: LogEntry): void {
    if (!shouldLog(entry.level)) return;

    const output: Record<string, unknown> = {
        timestamp: new Date().toISOString(),
        ...entry,
    };

    for (const key of Object.keys(output)) {
        if (output[key] === undefined) {
            delete output[key];
        }
    }

    console.log(JSON.stringify(output));
}

export const logger = {
    debug: (component: string, event: string, data?: Omit<LogEntry, 'level' | 'component' | 'event'>) =>
        log({ level: 'debug', component, event, ...data }),
    info: (component: string, event: string, data?: Omit<LogEntry, 'level' | 'component' | 'event'>) =>
        log({ level: 'info', component, event, ...data }),
    warn: (component: string, event: string, data?: Omit<LogEntry, 'level' | 'component' | 'event'>) =>
        log({ level: 'warn', component, event, ...data }),
    error: (component: string, event: string, data?: Omit<LogEntry, 'level' | 'component' | 'event'>) =>
        log({ level: 'error', component, event, ...data }),
};
