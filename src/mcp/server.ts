#!/usr/bin/env node
import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerReadTools } from './tools/reads.js';
import { registerWriteTools } from './tools/writes-registration.js';
import { registerActiveWorkTools } from './tools/active-work.js';
import { registerCommentInboxTools } from './tools/comment-inbox.js';

const { version } = createRequire(import.meta.url)('../../package.json');
const server = new McpServer({
  name: 'canopytag',
  version,
});

registerReadTools(server);
registerWriteTools(server);
registerActiveWorkTools(server);
registerCommentInboxTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);
