#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerReadTools } from './tools/reads.js';
import { registerWriteTools } from './tools/writes-registration.js';
import { registerActiveWorkTools } from './tools/active-work.js';
import { registerCommentInboxTools } from './tools/comment-inbox.js';

const server = new McpServer({
  name: 'canopytag',
  version: '0.1.0',
});

registerReadTools(server);
registerWriteTools(server);
registerActiveWorkTools(server);
registerCommentInboxTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);
