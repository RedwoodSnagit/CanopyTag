import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildCanopytagMcpServer,
  buildMergedMcpConfig,
  getMcpConfigPath,
  readMcpConfig,
  writeMcpConfig,
} from '../mcp.js';

describe('canopytag mcp helpers', () => {
  it('builds a canopytag MCP server entry for the target repo', () => {
    const repoRoot = path.join(os.tmpdir(), 'ct-mcp-repo');
    const server = buildCanopytagMcpServer(repoRoot);

    expect(server.command).toBe(process.execPath);
    expect(server.args[0]).toContain(path.join('tsx', 'dist', 'cli.mjs'));
    expect(server.args[1].replace(/\\/g, '/')).toMatch(/src\/mcp\/server\.ts$/);
    expect(server.env.REPO_ROOT).toBe(path.resolve(repoRoot));
  });

  it('merges canopytag into an existing MCP config without clobbering other servers', () => {
    const repoRoot = path.join(os.tmpdir(), 'ct-mcp-merge');
    const merged = buildMergedMcpConfig({
      note: 'keep me',
      mcpServers: {
        other: { command: 'uvx', args: ['tool'] },
      },
    }, repoRoot);

    expect(merged.note).toBe('keep me');
    expect(merged.mcpServers?.other).toEqual({ command: 'uvx', args: ['tool'] });
    expect(merged.mcpServers?.canopytag).toBeDefined();
  });

  it('prints only the generated entry and preserves other settings when writing', () => {
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-mcp-write-'));
    try {
      const configPath = getMcpConfigPath(repoRoot);
      const other = { command: 'uvx', args: ['tool'], env: { EXAMPLE: 'synthetic-env-marker' } };
      const original = JSON.stringify({
        note: 'keep me',
        mcpServers: { other },
      }, null, 2);
      fs.writeFileSync(configPath, original);

      const cli = path.resolve(import.meta.dirname, '../../../bin/canopytag.mjs');
      const preview = spawnSync(process.execPath, [
        cli, 'mcp', '--repo', repoRoot, '--agent-name', 'Example model', '--print',
      ], { encoding: 'utf-8', timeout: 15_000 });
      expect(preview.status).toBe(0);
      expect(preview.stdout + preview.stderr).not.toContain(other.env.EXAMPLE);
      const entry = buildCanopytagMcpServer(repoRoot, 'Example model');
      expect(JSON.parse(preview.stdout)).toEqual({ mcpServers: { canopytag: entry } });
      expect(fs.readFileSync(configPath, 'utf-8')).toBe(original);

      const result = writeMcpConfig(repoRoot, false, 'Example model');
      const written = readMcpConfig(configPath);

      expect(result.status).toBe('updated');
      expect(written.note).toBe('keep me');
      expect(written.mcpServers?.other).toEqual(other);
      expect(written.mcpServers?.canopytag).toEqual(entry);
    } finally {
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  }, 20_000);

  it('reads existing MCP configs with a UTF-8 BOM', () => {
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-mcp-bom-'));
    try {
      const configPath = getMcpConfigPath(repoRoot);
      fs.writeFileSync(configPath, '\uFEFF' + JSON.stringify({
        note: 'keep me',
      }, null, 2));

      expect(readMcpConfig(configPath).note).toBe('keep me');
    } finally {
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it('refuses to overwrite a different canopytag entry without --force', () => {
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-mcp-conflict-'));
    try {
      const configPath = getMcpConfigPath(repoRoot);
      fs.writeFileSync(configPath, JSON.stringify({
        mcpServers: {
          canopytag: {
            command: 'node',
            args: ['custom-entry.js'],
            env: { REPO_ROOT: repoRoot },
          },
        },
      }, null, 2));

      expect(() => writeMcpConfig(repoRoot)).toThrow(/already exists/i);
      expect(writeMcpConfig(repoRoot, true).status).toBe('updated');
    } finally {
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });
});

describe('buildCanopytagMcpServer — agent name', () => {
  it('omits CANOPYTAG_AGENT_NAME when no agent name is given', () => {
    const server = buildCanopytagMcpServer(process.cwd());
    expect(server.env.CANOPYTAG_AGENT_NAME).toBeUndefined();
    expect(server.env.REPO_ROOT).toBeDefined();
  });

  it('pins CANOPYTAG_AGENT_NAME when one is given', () => {
    const server = buildCanopytagMcpServer(process.cwd(), 'Claude Opus 5');
    expect(server.env.CANOPYTAG_AGENT_NAME).toBe('Claude Opus 5');
  });

  it('trims surrounding whitespace and ignores a blank name', () => {
    expect(buildCanopytagMcpServer(process.cwd(), '  Claude Opus 5  ').env.CANOPYTAG_AGENT_NAME)
      .toBe('Claude Opus 5');
    expect(buildCanopytagMcpServer(process.cwd(), '   ').env.CANOPYTAG_AGENT_NAME)
      .toBeUndefined();
  });
});
