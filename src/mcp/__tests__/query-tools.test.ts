import { afterEach, describe, expect, it, vi } from 'vitest';
import { readCanopy } from '../../backend/lib/canopy.js';
import { registerReadTools } from '../tools/reads.js';
import type { Canopy } from '../../shared/types.js';

vi.mock('../../backend/lib/canopy.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../backend/lib/canopy.js')>(),
  readCanopy: vi.fn(),
}));

describe('MCP query lifecycle disclosure', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('uses the shared query lifecycle warnings and successor routing', async () => {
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
    const response = await handlers.get('canopytag_query')!({ detail: 1 });
    expect(response.isError).not.toBe(true);
    expect(response.content[0].text).toContain('docs/previous.md [SUPERSEDED]');
    expect(response.content[0].text).toContain('REVIEW DUE superseded [LM-001]');
    expect(response.content[0].text).toContain('The protocol has a reviewed replacement.');
    expect(response.content[0].text).toContain('Successors: docs/current.md');
  });
});
