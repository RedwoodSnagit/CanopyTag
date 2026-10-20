import { afterEach, describe, expect, it, vi } from 'vitest';
import { readCanopy, writeCanopy } from '../../backend/lib/canopy.js';
import { writeAnalytics } from '../../backend/lib/analytics.js';
import { buildComments, renderComments } from '../../cli/comments.js';
import { registerReadTools } from '../tools/reads.js';
import type { Canopy } from '../../shared/types.js';

vi.mock('../../backend/lib/canopy.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../backend/lib/canopy.js')>(),
  readCanopy: vi.fn(), writeCanopy: vi.fn(),
}));
vi.mock('../../backend/lib/analytics.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../backend/lib/analytics.js')>(),
  writeAnalytics: vi.fn(),
}));

function handler() {
  const handlers = new Map<string, (params: any) => Promise<any>>();
  registerReadTools({ tool: (name: string, _description: string, _schema: unknown, callback: any) => handlers.set(name, callback) } as any);
  return handlers.get('canopytag_comments')!;
}

const canopy: Canopy = {
  version: 1, repoRoot: '', lastModifiedAt: '', features: {},
  files: { 'docs/old.md': { featureId: 'contracts', comments: [
    { id: 'RC-001', text: 'Check this boundary.', author: { role: 'agent', name: 'Model One' }, createdAt: '2026-07-01T10:00:00Z', type: 'finding', confidence: 3 },
    { text: 'Legacy question.', author: 'human' } as any,
  ] } },
};

describe('MCP comments read surface', () => {
  afterEach(() => vi.clearAllMocks());

  it('shares CLI filtering, complete JSON and text rendering without writes', async () => {
    const before = JSON.stringify(canopy);
    vi.mocked(readCanopy).mockReturnValue(canopy);
    const read = handler();
    const options = { since: '2026-07-01', author: 'model one', role: 'agent' as const, type: 'finding' as const, search: 'boundary', file: 'docs/old.md', feature: 'CONTRACTS', limit: 1 };
    const expected = buildComments(canopy, options);
    const json = await read({ ...options, format: 'json' });
    const text = await read(options);

    expect(JSON.parse(json.content[0].text)).toEqual(expected);
    expect(text.content[0].text).toBe(renderComments(expected));
    expect(writeCanopy).not.toHaveBeenCalled();
    expect(writeAnalytics).not.toHaveBeenCalled();
    expect(JSON.stringify(canopy)).toBe(before);
  });

  it('returns actionable shared validation errors for invalid since and limits', async () => {
    vi.mocked(readCanopy).mockReturnValue(canopy);
    const read = handler();
    const invalidDate = await read({ since: '2026-02-30' });
    expect(invalidDate.isError).toBe(true);
    expect(invalidDate.content[0].text).toContain('valid YYYY-MM-DD');
    const invalidLimit = await read({ limit: 101 });
    expect(invalidLimit.isError).toBe(true);
    expect(invalidLimit.content[0].text).toContain('integer between 1 and 100');
    expect(writeCanopy).not.toHaveBeenCalled();
    expect(writeAnalytics).not.toHaveBeenCalled();
  });

  it('retains missing IDs and unknown chronology when since is absent', async () => {
    vi.mocked(readCanopy).mockReturnValue(canopy);
    const response = await handler()({ format: 'json', role: 'human', type: 'note' });
    const result = JSON.parse(response.content[0].text);
    expect(result.comments).toHaveLength(1);
    expect(result.comments[0]).toMatchObject({ text: 'Legacy question.', chronology: 'unknown', author: 'human' });
    expect(result.comments[0]).not.toHaveProperty('id');
    expect(result.comments[0]).not.toHaveProperty('createdAt');
    expect(result.comments[0]).not.toHaveProperty('type');
  });
});
