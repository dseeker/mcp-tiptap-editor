import { tiptapTools } from './tiptap.js';
import { z } from 'zod';
import { FastMCP } from 'fastmcp';

// Central tool registry
export const toolRegistry: Record<string, any> = {
  ...tiptapTools
};

// Helper to register tools with MCP server
export function registerTools(server: FastMCP): void {
  Object.entries(toolRegistry).forEach(([name, tool]) => {
    server.addTool({
      name,
      description: tool.description,
      parameters: z.object(tool.inputSchema),
      annotations: tool.annotations,
      execute: tool.handler
    });
  });
}
