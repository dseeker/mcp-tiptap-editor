import { tiptapGroupedTools } from './tiptap-grouped.js';
import { z } from 'zod';
import { FastMCP } from 'fastmcp';

// Central tool registry - grouped tools for better AI discoverability
export const toolRegistry: Record<string, any> = Object.fromEntries(
  tiptapGroupedTools.map((tool) => [tool.name, tool])
);

// Helper to register tools with MCP server
export function registerTools(server: FastMCP): void {
  Object.entries(toolRegistry).forEach(([name, tool]) => {
    server.addTool({
      name,
      description: tool.description,
      parameters: tool.inputSchema,
      annotations: tool.annotations,
      execute: tool.handler
    });
  });

  console.log(`Registered ${Object.keys(toolRegistry).length} grouped tools`);
}
