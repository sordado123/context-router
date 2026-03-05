export interface ToolResult {
    toolName: string;
    filePath?: string;
    content: string;
    callId: string;
}

const FILE_TOOL_NAMES = new Set([
    'read_file',
    'write_file',
    'create_file',
    'edit_file',
    'replace_in_file',
    'search_files',
    'list_files',
]);

export function extractToolResults(
    messages: Array<{
        role: string;
        content?: string | null;
        tool_calls?: Array<{
            id: string;
            type: 'function';
            function: { name: string; arguments: string };
        }>;
        tool_call_id?: string;
        name?: string;
    }>
): ToolResult[] {
    const results: ToolResult[] = [];

    for (let idx = 0; idx < messages.length; idx++) {
        const msg = messages[idx]!;
        if (msg.role !== 'tool') continue;

        const toolName = msg.name ?? 'unknown';
        const content = typeof msg.content === 'string' ? msg.content : '';
        const callId = msg.tool_call_id ?? '';

        if (!FILE_TOOL_NAMES.has(toolName)) continue;

        if (content.length < 10) continue;

        let filePath: string | undefined;

        for (let i = idx - 1; i >= 0; i--) {
            const prev = messages[i]!;
            if (prev.role === 'assistant' && prev.tool_calls) {
                const call = prev.tool_calls.find(tc => tc.id === callId);
                if (call?.function?.arguments) {
                    try {
                        const args = JSON.parse(call.function.arguments);
                        filePath = args.path ?? args.file_path ?? args.target_file;
                    } catch {
                        // malformed JSON — skip
                    }
                }
                break;
            }
        }

        results.push({
            toolName,
            filePath,
            content,
            callId,
        });
    }

    return results;
}

export function formatToolContent(tool: ToolResult): string {
    let formatted = `[TOOL: ${tool.toolName}]`;
    if (tool.filePath) formatted += `\nFile: ${tool.filePath}`;
    formatted += `\n\n${tool.content}`;
    return formatted;
}
