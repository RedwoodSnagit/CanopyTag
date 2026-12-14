import { afterEach, describe, expect, it, vi } from 'vitest';
import { readCanopy } from '../../backend/lib/canopy.js';
import { registerReadTools } from '../tools/reads.js';
import type { Canopy } from '../../shared/types.js';

vi.mock('../../backend/lib/canopy.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../backend/lib/canopy.js')>(),
  readCanopy: vi.fn(),
}));

describe('MCP query lifecycle disclosure', () => {
  it('keeps focus within supplied paths, including an explicitly empty set', async () => {
    vi.mocked(readCanopy).mockReturnValue({
      version: 1, repoRoot: '', features: {}, files: { 'external.md': { title: 'Watershed' } },
    });
    const handlers = new Map<string, (params: any) => Promise<any>>();
    registerReadTools({
      tool: (name: string, _description: string, _schema: unknown, handler: any) => handlers.set(name, handler),
    } as any);
    const focus = handlers.get('canopytag_focus')!;
    const empty = await focus({ question: 'watershed', paths: [] });
    expect(empty.content[0].text).toContain('No paths supplied');
    const hits = await focus({ question: 'watershed', paths: ['watershed.ts', 'z.ts'], limit: 1 });
    expect(hits.content[0].text).toContain('watershed.ts [no card]');
    expect(hits.content[0].text).not.toContain('external.md');
    expect(hits.content[0].text).toContain('--offset 1');
    const paths = Array.from({ length: 51 }, (_, n) => 'watershed_' + n + '.ts');
    const scan = await focus({ question: 'watershed', paths });
    expect(scan.content[0].text).toContain('4. watershed_');
    const fifty = await focus({ question: 'watershed', paths, limit: 50 });
    expect(fifty.content[0].text).toContain('--offset 50');
    const error = await focus({ question: 'watershed', paths: ['../outside'] });
    expect(error.isError).toBe(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it.each([{ detail: 1 }, { browse: true }])('shows shared lifecycle warnings and successors with %j', async (options) => {
    vi.useFakeTimers().setSystemTime(new Date(2026, 6, 9, 12));
    const canopy: Canopy = {
      version: 1,
      repoRoot: '',
      lastModifiedAt: '2026-07-01T12:00:00Z',
      features: {},
      files: {
        'docs/previous.md': {
          status: 'superseded',
          lifecycleMarks: [{
            id: 'LM-001',
            type: 'superseded',
            reason: 'The protocol has a reviewed replacement.',
            createdAt: '2026-07-01T12:00:00Z',
            createdBy: { role: 'human', name: 'reviewer' },
            reviewAfter: '2026-07-09',
            supersededBy: ['docs/current.md'],
          }],
        },
      },
    };
    vi.mocked(readCanopy).mockReturnValue(canopy);
    const handlers = new Map<string, (params: any) => Promise<any>>();
    registerReadTools({
      tool: (name: string, _description: string, _schema: unknown, handler: any) => {
        handlers.set(name, handler);
      },
    } as any);

    // Untargeted read avoids writing query analytics during this contract test.
    const response = await handlers.get('canopytag_query')!(options);
    expect(response.isError).not.toBe(true);
    expect(response.content[0].text).toContain('docs/previous.md [SUPERSEDED]');
    expect(response.content[0].text).toContain('REVIEW DUE superseded [LM-001]');
    expect(response.content[0].text).toContain('The protocol has a reviewed replacement.');
    expect(response.content[0].text).toContain('Successors: docs/current.md');
  });

  it('exposes full summaries in browse mode and supports explicit connection depth', async () => {
    const summary = 'Preserve this entire authored summary because the ending identifies the exact runtime state that the caller can trust.';
    vi.mocked(readCanopy).mockReturnValue({
      version: 1,
      repoRoot: '',
      lastModifiedAt: '2026-07-01T12:00:00Z',
      features: { engine: { name: 'Engine' } },
      files: {
        'src/entry.ts': {
          featureId: 'engine',
          summary,
          authorityLevel: 'specification',
          relatedFiles: [{ path: 'src/adapter.ts', relation: 'implements', closeness: 4 }],
        },
        'src/adapter.ts': { summary: 'Connection to the runtime.' },
      },
    });
    const handlers = new Map<string, (params: any) => Promise<any>>();
    registerReadTools({
      tool: (name: string, _description: string, _schema: unknown, handler: any) => {
        handlers.set(name, handler);
      },
    } as any);

    const query = handlers.get('canopytag_query')!;
    const browse = await query({ browse: true, limit: 1 });
    const expanded = await query({ browse: true, limit: 1, detail: 2 });

    expect(browse.isError).not.toBe(true);
    expect(browse.content[0].text).toContain(summary);
    expect(browse.content[0].text).not.toContain('src/adapter.ts');
    expect(expanded.content[0].text).toContain('src/adapter.ts');
  });
});
