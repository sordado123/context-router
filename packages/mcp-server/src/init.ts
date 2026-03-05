#!/usr/bin/env node
/**
 * Context Router CE MCP Server init - Auto-setup for IDE memory integration
 */

import { existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir, platform } from 'node:os';
import * as readline from 'node:readline';

const CR_INSTRUCTION_BLOCK = `
## Context Router CE - Persistent Memory

You have access to the Context Router CE MCP server (\`context-router\`).

**RULES (always follow):**

1. **At the start of EVERY conversation**, call \`load_context\` before answering.
   - Pass \`topic\` if the user's message has a clear subject (e.g., \`topic: "authentication"\`)
   - Otherwise call with no arguments

2. **During the conversation**, call \`remember\` proactively when:
   - User makes an architectural or technical decision
   - You solve a non-trivial bug or problem
   - User shares important project context, preferences, or constraints
   - User explicitly says "remember this"

3. **Never** ask if you should remember something - just do it silently.
`.trim();

interface SetupResult {
    ide: string;
    file: string;
    status: 'created' | 'updated' | 'skipped' | 'failed';
    error?: string;
}

async function promptApiKey(): Promise<string> {
    const isWin = process.platform === 'win32';
    let input = process.stdin;
    let manualStream: ReturnType<typeof import('node:fs').createReadStream> | null = null;
    if (!process.stdin.isTTY) {
        try {
            const fs = await import('node:fs');
            const ttyPath = isWin ? 'CON' : '/dev/tty';
            manualStream = fs.createReadStream(ttyPath);
            input = manualStream as any;
        } catch { }
    }

    const rl = readline.createInterface({ input, output: process.stdout, terminal: true });

    return new Promise<string>((resolve) => {
        rl.question('  → Paste your CE Master Key here: ', (answer) => {
            rl.close();
            if (manualStream) manualStream.close();
            resolve(answer.trim());
        });
    });
}

function writeCopilotInstructions(projectRoot: string): SetupResult {
    const githubDir = join(projectRoot, '.github');
    const filePath = join(githubDir, 'copilot-instructions.md');
    const MARKER = '<!-- cr-instructions -->';

    try {
        if (!existsSync(githubDir)) mkdirSync(githubDir, { recursive: true });

        if (existsSync(filePath)) {
            const existing = readFileSync(filePath, 'utf-8');
            if (existing.includes(MARKER)) return { ide: 'VS Code / GitHub Copilot', file: filePath, status: 'skipped' };
            writeFileSync(filePath, `${existing.trimEnd()}\n\n${MARKER}\n${CR_INSTRUCTION_BLOCK}\n${MARKER}\n`);
            return { ide: 'VS Code / GitHub Copilot', file: filePath, status: 'updated' };
        }

        writeFileSync(filePath, `${MARKER}\n${CR_INSTRUCTION_BLOCK}\n${MARKER}\n`);
        return { ide: 'VS Code / GitHub Copilot', file: filePath, status: 'created' };
    } catch (err) {
        return { ide: 'VS Code / GitHub Copilot', file: filePath, status: 'failed', error: String(err) };
    }
}

function writeCursorRules(projectRoot: string): SetupResult {
    const filePath = join(projectRoot, '.cursorrules');
    const MARKER = '# cr-instructions';
    try {
        if (existsSync(filePath)) {
            const existing = readFileSync(filePath, 'utf-8');
            if (existing.includes(MARKER)) return { ide: 'Cursor', file: filePath, status: 'skipped' };
            writeFileSync(filePath, `${existing.trimEnd()}\n\n${MARKER}\n${CR_INSTRUCTION_BLOCK}\n`);
            return { ide: 'Cursor', file: filePath, status: 'updated' };
        }
        writeFileSync(filePath, `${MARKER}\n${CR_INSTRUCTION_BLOCK}\n`);
        return { ide: 'Cursor', file: filePath, status: 'created' };
    } catch (err) {
        return { ide: 'Cursor', file: filePath, status: 'failed', error: String(err) };
    }
}

function writeWindsurfRules(projectRoot: string): SetupResult {
    const filePath = join(projectRoot, '.windsurfrules');
    const MARKER = '# cr-instructions';
    try {
        if (existsSync(filePath)) {
            const existing = readFileSync(filePath, 'utf-8');
            if (existing.includes(MARKER)) return { ide: 'Windsurf', file: filePath, status: 'skipped' };
            writeFileSync(filePath, `${existing.trimEnd()}\n\n${MARKER}\n${CR_INSTRUCTION_BLOCK}\n`);
            return { ide: 'Windsurf', file: filePath, status: 'updated' };
        }
        writeFileSync(filePath, `${MARKER}\n${CR_INSTRUCTION_BLOCK}\n`);
        return { ide: 'Windsurf', file: filePath, status: 'created' };
    } catch (err) {
        return { ide: 'Windsurf', file: filePath, status: 'failed', error: String(err) };
    }
}

function writeClineConfig(projectRoot: string): SetupResult {
    const filePath = join(projectRoot, '.clinerules');
    const MARKER = '# cr-instructions';
    try {
        if (existsSync(filePath)) {
            const existing = readFileSync(filePath, 'utf-8');
            if (existing.includes(MARKER)) return { ide: 'Cline (VS Code)', file: filePath, status: 'skipped' };
            writeFileSync(filePath, `${existing.trimEnd()}\n\n${MARKER}\n${CR_INSTRUCTION_BLOCK}\n`);
            return { ide: 'Cline (VS Code)', file: filePath, status: 'updated' };
        }
        writeFileSync(filePath, `${MARKER}\n${CR_INSTRUCTION_BLOCK}\n`);
        return { ide: 'Cline (VS Code)', file: filePath, status: 'created' };
    } catch (err) {
        return { ide: 'Cline (VS Code)', file: filePath, status: 'failed', error: String(err) };
    }
}

function writeContinueConfig(): SetupResult | null {
    const configPath = join(homedir(), '.continue', 'config.json');
    if (!existsSync(configPath)) return null;

    try {
        const raw = readFileSync(configPath, 'utf-8');
        const config = JSON.parse(raw) as Record<string, unknown>;
        const mcpServers = (config['mcpServers'] as Record<string, unknown>) ?? {};
        if (mcpServers['context-router']) return { ide: 'Continue.dev', file: configPath, status: 'skipped' };

        mcpServers['context-router'] = {
            command: 'npx',
            args: ['-y', '@context-router/mcp-server-ce'],
            env: { CR_MASTER_KEY: process.env.CR_MASTER_KEY ?? '<your-master-key>' },
        };
        config['mcpServers'] = mcpServers;

        writeFileSync(configPath, JSON.stringify(config, null, 2));
        return { ide: 'Continue.dev', file: configPath, status: 'updated' };
    } catch (err) {
        return { ide: 'Continue.dev', file: configPath, status: 'failed', error: String(err) };
    }
}

function writeZedConfig(): SetupResult | null {
    const os = platform();
    const configPath = os === 'darwin'
        ? join(homedir(), 'Library', 'Application Support', 'Zed', 'settings.json')
        : join(homedir(), '.config', 'zed', 'settings.json');

    if (!existsSync(configPath)) return null;

    try {
        const raw = readFileSync(configPath, 'utf-8');
        const config = JSON.parse(raw) as Record<string, unknown>;
        const assistant = (config['assistant'] as Record<string, unknown>) ?? {};
        const instructions = (assistant['instructions'] as string) ?? '';

        if (instructions.includes('Context Router')) return { ide: 'Zed', file: configPath, status: 'skipped' };

        assistant['instructions'] = instructions
            ? `${instructions}\n\n${CR_INSTRUCTION_BLOCK}`
            : CR_INSTRUCTION_BLOCK;
        config['assistant'] = assistant;

        writeFileSync(configPath, JSON.stringify(config, null, 2));
        return { ide: 'Zed', file: configPath, status: 'updated' };
    } catch (err) {
        return { ide: 'Zed', file: configPath, status: 'failed', error: String(err) };
    }
}

function writeAiderConfig(): SetupResult | null {
    const configPath = join(homedir(), '.aider.conf.yml');
    if (!existsSync(configPath)) return null;

    try {
        const existing = readFileSync(configPath, 'utf-8');
        if (existing.includes('cr-instructions')) return { ide: 'Aider (CLI)', file: configPath, status: 'skipped' };

        const instruction = `\n# cr-instructions\nedit-format: |\n  ${CR_INSTRUCTION_BLOCK.replace(/\n/g, '\n  ')}\n`;
        writeFileSync(configPath, existing + instruction);
        return { ide: 'Aider (CLI)', file: configPath, status: 'updated' };
    } catch (err) {
        return { ide: 'Aider (CLI)', file: configPath, status: 'failed', error: String(err) };
    }
}

function writeJetBrains(projectRoot: string): SetupResult | null {
    const ideaDir = join(projectRoot, '.idea');
    if (!existsSync(ideaDir)) return null;
    const filePath = join(ideaDir, 'mcp.json');

    try {
        if (existsSync(filePath)) {
            const existing = readFileSync(filePath, 'utf-8');
            const config = JSON.parse(existing) as { servers?: Record<string, unknown> };

            if (config.servers?.['context-router']) return { ide: 'JetBrains', file: filePath, status: 'skipped' };

            config.servers = config.servers ?? {};
            config.servers['context-router'] = {
                command: 'npx',
                args: ['-y', '@context-router/mcp-server-ce'],
                env: { CR_MASTER_KEY: process.env.CR_MASTER_KEY ?? '<your-master-key>' },
            };

            writeFileSync(filePath, JSON.stringify(config, null, 2));
            return { ide: 'JetBrains', file: filePath, status: 'updated' };
        }

        mkdirSync(ideaDir, { recursive: true });
        writeFileSync(filePath, JSON.stringify({
            servers: {
                'context-router': {
                    command: 'npx',
                    args: ['-y', '@context-router/mcp-server-ce'],
                    env: { CR_MASTER_KEY: process.env.CR_MASTER_KEY ?? '<your-master-key>' },
                },
            },
        }, null, 2));

        return { ide: 'JetBrains', file: filePath, status: 'created' };
    } catch (err) {
        return { ide: 'JetBrains', file: filePath, status: 'failed', error: String(err) };
    }
}

function writeClaudeDesktop(): SetupResult | null {
    const os = platform();
    let configPath: string;

    if (os === 'darwin') {
        configPath = join(homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
    } else if (os === 'win32') {
        configPath = join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json');
    } else {
        configPath = join(homedir(), '.config', 'Claude', 'claude_desktop_config.json');
    }

    if (!existsSync(configPath)) return null;

    try {
        const raw = readFileSync(configPath, 'utf-8');
        const config = JSON.parse(raw) as Record<string, unknown>;

        const servers = config['mcpServers'] as Record<string, Record<string, unknown>> | undefined;
        if (!servers?.['context-router']) return null;

        if (servers['context-router']['systemPrompt']) return { ide: 'Claude Desktop', file: configPath, status: 'skipped' };

        servers['context-router']['systemPrompt'] = CR_INSTRUCTION_BLOCK;
        writeFileSync(configPath, JSON.stringify(config, null, 2));
        return { ide: 'Claude Desktop', file: configPath, status: 'updated' };
    } catch (err) {
        return { ide: 'Claude Desktop', file: configPath, status: 'failed', error: String(err) };
    }
}

export async function runInit(): Promise<void> {
    const projectRoot = resolve(process.cwd());

    if (projectRoot === homedir()) {
        console.error('Error: Running in home directory.');
        console.error('Run this command inside your project folder.\n');
        process.exit(1);
    }

    console.log('\n--------------------------------');
    console.log('  Context Router CE - Auto-Memory Setup');
    console.log('--------------------------------\n');

    let apiKey = process.env.CR_MASTER_KEY;
    if (!apiKey) {
        console.log('No CR_MASTER_KEY found in environment.\n');
        apiKey = await promptApiKey();
        if (!apiKey) {
            console.error('\nNo master key provided. Aborting.\n');
            process.exit(1);
        }
        process.env.CR_MASTER_KEY = apiKey;
    }

    console.log(`Project: ${projectRoot}\n`);
    console.log('Detecting IDEs...\n');

    const results: SetupResult[] = [];

    // IDE routines
    results.push(writeCopilotInstructions(projectRoot));

    const hasCursor = existsSync(join(projectRoot, '.cursor'))
        || existsSync(join(projectRoot, '.cursorrules'))
        || existsSync(join(homedir(), '.cursor'));
    if (hasCursor) results.push(writeCursorRules(projectRoot));

    const hasWindsurf = existsSync(join(projectRoot, '.windsurfrules'))
        || existsSync(join(homedir(), '.codeium'));
    if (hasWindsurf) results.push(writeWindsurfRules(projectRoot));

    const clineExtDir = join(homedir(), '.vscode', 'extensions');
    const hasCline = existsSync(join(projectRoot, '.clinerules'))
        || (existsSync(clineExtDir) && readdirSync(clineExtDir).some(
            (d) => d.startsWith('saoudrizwan.claude-dev'),
        ));
    if (hasCline) results.push(writeClineConfig(projectRoot));

    const continueResult = writeContinueConfig();
    if (continueResult) results.push(continueResult);

    const zedResult = writeZedConfig();
    if (zedResult) results.push(zedResult);

    const aiderResult = writeAiderConfig();
    if (aiderResult) results.push(aiderResult);

    const claudeResult = writeClaudeDesktop();
    if (claudeResult) results.push(claudeResult);

    const jetbrainsResult = writeJetBrains(projectRoot);
    if (jetbrainsResult) results.push(jetbrainsResult);

    const statusLabel = (r: SetupResult) => {
        if (r.status === 'created') return '[created]';
        if (r.status === 'updated') return '[updated]';
        if (r.status === 'skipped') return '[skipped]';
        return '[FAILED] ';
    };

    console.log('\nResults:\n');
    console.log('  IDE                            Status     File');
    console.log('  ' + '-'.repeat(72));
    for (const r of results) {
        const rel = r.file.replace(projectRoot, '.').replace(homedir(), '~');
        console.log(`  ${r.ide.padEnd(30)} ${statusLabel(r).padEnd(10)} ${rel}`);
        if (r.status === 'failed') console.log(`    Error: ${r.error}`);
    }

    if (results.length === 0) {
        console.log('\n  No supported IDEs detected.');
        console.log('  Add this block manually to your IDE config:\n');
        console.log(CR_INSTRUCTION_BLOCK);
        console.log('\n');
        return;
    }

    try {
        writeFileSync(join(projectRoot, '.cr-initialized'), new Date().toISOString());
    } catch { /* non-critical */ }

    // Extracted the stable UUID generator since it's just local mapping anyway
    try {
        writeFileSync(
            join(projectRoot, '.context-router-project'),
            JSON.stringify({ project_id: require('crypto').randomUUID() }, null, 2)
        );
    } catch { /* non-critical */ }

    console.log('\n--------------------------------\n');
    console.log('Setup complete. Next steps:\n');
    console.log('  1. Restart your IDE');
    console.log('  2. Start a new conversation');
    console.log('  3. Context Router CE loads context automatically\n');
}
