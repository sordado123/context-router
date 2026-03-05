#!/usr/bin/env bun
/**
 * Context Router CE MCP Server — persistent memory for any IDE.
 *
 * Transports:
 *   stdio  — default, for local IDE integration (Copilot, Cursor, Claude Desktop)
 *   http   — via --http flag, for remote/VPS deployment (Streamable HTTP, Bun-native)
 *
 * Commands:
 *   (default)  — start the MCP server via stdio
 *   --http     — start the MCP server via HTTP/Streamable
 *   --init     — one-time setup: writes IDE instruction files for zero-friction
 *
 * Env vars:
 *   CR_MASTER_KEY  — required, your master key for CE
 *   CR_API_URL  — optional, defaults to http://localhost:3700 for CE
 *   CR_PORT     — optional, HTTP transport port (default: 3800)
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CRClient } from './api-client.js';
import { registerTools } from './tools.js';
import { registerResources } from './resources.js';
import { registerPrompts } from './prompts.js';
import { runInit } from './init.js';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const apiKey = process.env.CR_MASTER_KEY;

// ── init command (no API key needed) ──
if (process.argv.includes('--init') || process.argv.includes('init')) {
    await runInit();
    process.exit(0);
}

if (!apiKey) {
    console.error('❌ CR_MASTER_KEY environment variable is required.');
    console.error('   Ensure your Context Router CE is running and use the same master key.');
    process.exit(1);
}

const apiUrl = process.env.CR_API_URL ?? 'http://localhost:3700';
const client = new CRClient(apiUrl, apiKey);
const isHttp = process.argv.includes('--http');

function readProjectId(): string | undefined {
    if (process.env.CR_PROJECT_ID) return process.env.CR_PROJECT_ID;
    try {
        const file = join(process.cwd(), '.context-router-project');
        if (existsSync(file)) {
            const data = JSON.parse(readFileSync(file, 'utf-8')) as { project_id?: string };
            return data.project_id;
        }
    } catch { /* non-critical */ }
    return undefined;
}

const projectId = readProjectId();

if (isHttp) {
    const port = Number(process.env.CR_PORT ?? 3800);

    const httpServer = Bun.serve({
        port,
        async fetch(req: Request): Promise<Response> {
            const url = new URL(req.url);

            if (url.pathname === '/health') {
                return Response.json({ status: 'ok', server: 'context-router-mcp', version: '0.1.0-ce' });
            }

            if (url.pathname === '/mcp') {
                const server = new McpServer({ name: 'context-router', version: '0.1.0-ce' });
                registerTools(server, client, projectId);
                registerResources(server, client);
                registerPrompts(server, client);

                const transport = new WebStandardStreamableHTTPServerTransport({
                    sessionIdGenerator: undefined,
                });

                await server.connect(transport);
                return transport.handleRequest(req);
            }

            return new Response('Not found', { status: 404 });
        },
    });

    console.log(`🧠 Context Router CE MCP Server (HTTP/Streamable) running on port ${httpServer.port}`);
    console.log(`   Endpoint: http://localhost:${httpServer.port}/mcp`);
    console.log(`   Health:   http://localhost:${httpServer.port}/health`);
} else {
    // stdio transport 
    const server = new McpServer({ name: 'context-router', version: '0.1.0-ce' });
    registerTools(server, client, projectId);
    registerResources(server, client);
    registerPrompts(server, client);

    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error('🧠 Context Router CE MCP Server (stdio) connected');
}
