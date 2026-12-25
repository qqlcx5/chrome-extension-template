export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, any>;
}

export declare const MCP_TOOLS: McpToolDef[];

export declare function callMcpTool(
  name: string,
  args?: Record<string, any>,
  rootAbs?: string,
): {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
};

export declare function handleJsonRpc(
  msg: unknown,
  rootAbs?: string,
): Record<string, any> | null;
