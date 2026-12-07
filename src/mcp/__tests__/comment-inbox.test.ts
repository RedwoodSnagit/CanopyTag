import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, it, vi } from 'vitest';
import { registerCommentInboxTools } from '../tools/comment-inbox.js';

it('exposes the live inbox lifecycle with attributable, structured MCP results', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-live-mcp-'));
  const server = new McpServer({ name: 'canopytag', version: '1.0.0' });
  const client = new Client({ name: 'test', version: '1.0.0' });
  try {
    const canopyDir = path.join(repo, 'canopytag');
    fs.mkdirSync(canopyDir);
    fs.writeFileSync(path.join(repo, 'contract.md'), 'First version.\n');
    const canopyFile = path.join(canopyDir, 'canopy.json');
    fs.writeFileSync(canopyFile, JSON.stringify({ version: 1, files: { 'contract.md': {} } }));
    const before = fs.readFileSync(canopyFile);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
    git('init', '--quiet');
    git('config', '--local', 'core.autocrlf', 'false');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Seed');
    vi.stubEnv('REPO_ROOT', repo);

    registerCommentInboxTools(server);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    const submit = await client.callTool({ name: 'canopytag_submit_live_comment', arguments: {
      file: 'contract.md', text: 'Verify contract ownership.', type: 'finding', agent_name: 'Model One',
      agent_session: 'review-a', operation_id: 'mcp-finding',
    } });
    expect(submit.isError).toBeUndefined();
    expect(submit.structuredContent).toMatchObject({ id: expect.any(String), source_commit: git('rev-parse', 'HEAD').trim(),
      author: { role: 'agent', name: 'Model One', session: 'review-a' } });
    const artifactId = (submit.structuredContent as { id: string }).id;
    expect(fs.readFileSync(canopyFile)).toEqual(before);

    const listed = await client.callTool({ name: 'canopytag_comment_inbox', arguments: { file: 'contract.md', limit: 1 } });
    expect(listed.isError).toBeUndefined();
    expect(listed.structuredContent).toMatchObject({ comments: [{ id: artifactId, applicability: 'matching' }] });

    const promote = await client.callTool({ name: 'canopytag_promote_live_comment', arguments: { artifact_id: artifactId } });
    expect(promote.isError).toBeUndefined();
    expect(promote.structuredContent).toMatchObject({ already_promoted: false, comment: { text: 'Verify contract ownership.' } });
    expect(JSON.parse(fs.readFileSync(canopyFile, 'utf8')).files['contract.md'].comments).toHaveLength(1);
  } finally {
    await client.close();
    await server.close();
    vi.unstubAllEnvs();
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
