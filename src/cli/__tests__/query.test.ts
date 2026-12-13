import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildQuery } from '../query';
import type { Canopy, LifecycleMark } from '../../shared/types';

const GRAPH_CANOPY: Canopy = {
  version: 1,
  repoRoot: '.',
  lastModifiedAt: '2026-04-24T00:00:00Z',
  files: {
    'src/a.ts': {
      title: 'Engine Entry',
      summary: 'Entry point for the feature.',
      authorityLevel: 'specification',
      status: 'active',
      featureId: 'engine',
      relatedFiles: [
        { path: 'src/b.ts', closeness: 4, relation: 'implements' },
        { path: 'secret/neutrino-bridge.ts', closeness: 4, relation: 'doc-for' },
      ],
    },
    'src/b.ts': {
      summary: 'Middle layer.',
      authorityLevel: 'guideline',
      status: 'active',
      relatedFiles: [
        { path: 'src/c.ts', closeness: 4, relation: 'test-of' },
      ],
    },
    'src/c.ts': {
      summary: 'Second-hop file.',
      authorityLevel: 'idea',
      status: 'active',
    },
  },
  features: {
    engine: {
      name: 'Engine',
      description: 'Feature graph test fixture.',
    },
  },
};

describe('buildQuery connection traversal', () => {
  it('keeps detail 2 compact with one-hop connections', () => {
    const result = buildQuery(GRAPH_CANOPY, { feature: 'engine' }, { detail: 2 });

    expect(result.text).toContain('src/a.ts');
    expect(result.text).toContain('src/b.ts');
    expect(result.text).not.toContain('src/c.ts');
    expect(result.matchedPaths).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('walks connections-of-connections at detail 3 and above', () => {
    const result = buildQuery(GRAPH_CANOPY, { feature: 'engine' }, { detail: 3 });

    expect(result.text).toContain('src/c.ts');
    expect(result.text).toContain('hop 2 via src/b.ts');
    expect(result.matchedPaths).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts']);
  });

  it('applies relation filters to every traversal hop', () => {
    const result = buildQuery(GRAPH_CANOPY, { feature: 'engine' }, {
      detail: 3,
      relation: 'implements',
    });

    expect(result.text).toContain('src/b.ts');
    expect(result.text).not.toContain('src/c.ts');
    expect(result.matchedPaths).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('shows title and match evidence for catalogue search results', () => {
    const result = buildQuery(GRAPH_CANOPY, { feature: 'engine' }, {
      search: 'entry',
      detail: 1,
    });

    expect(result.text).toContain('Title: Engine Entry');
    expect(result.text).toContain('Match fields: title, summary');
    expect(result.text).toContain('Match terms: entry');
    expect(result.matchedPaths).toEqual(['src/a.ts']);
  });

  it('composes catalogue search with metadata filters before ranking', () => {
    const canopy: Canopy = {
      ...GRAPH_CANOPY,
      files: {
        ...GRAPH_CANOPY.files,
        'docs/other.md': {
          title: 'Engine Entry',
          featureId: 'other',
          status: 'active',
        },
      },
    };

    const result = buildQuery(canopy, { feature: 'engine' }, { search: 'entry' });

    expect(result.matchedPaths).toEqual(['src/a.ts']);
    expect(result.text).not.toContain('docs/other.md');
  });

  it('keeps relation traversal after search but does not treat relation paths as search prose', () => {
    const traversed = buildQuery(GRAPH_CANOPY, { feature: 'engine' }, {
      search: 'entry',
      detail: 3,
    });
    const relationOnly = buildQuery(GRAPH_CANOPY, { feature: 'engine' }, {
      search: 'neutrino',
      detail: 3,
    });

    expect(traversed.matchedPaths).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts']);
    expect(relationOnly.matchedPaths).toEqual([]);
  });
});

describe('buildQuery catalogue browsing', () => {
  it('groups paths by feature while preserving original search ranks and full authored prose', () => {
    const firstLine = 'Reviewing an annotation records what was checked, including the original review date and reviewer.';
    const secondLine = 'Changing a tag leaves that prior review intact.';
    const canopy: Canopy = {
      ...GRAPH_CANOPY,
      files: {
        'src/a.ts': { title: 'Lookup', featureId: 'engine', summary: `${firstLine}\n${secondLine}` },
        'src/b.ts': { title: 'Lookup', featureId: 'transport' },
        'src/c.ts': { title: 'Lookup', featureId: 'engine' },
        'src/d.ts': { title: 'Lookup' },
      },
      features: {
        engine: GRAPH_CANOPY.features.engine,
        transport: { name: 'Network', description: 'Communication with the client.' },
      },
    };

    const ranked = buildQuery(canopy, {}, { search: 'lookup' });
    const browsed = buildQuery(canopy, {}, { search: 'lookup', browse: true });

    expect(ranked.matchedPaths).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts']);
    expect(browsed.matchedPaths).toEqual(ranked.matchedPaths);
    expect(browsed.text).toMatch(/Engine[^\n]*engine/);
    expect(browsed.text).toMatch(/Network[^\n]*transport/);
    expect(browsed.text).toContain('No feature assigned');
    expect(browsed.text.indexOf('src/c.ts')).toBeLessThan(browsed.text.indexOf('src/b.ts'));
    ranked.matchedPaths.forEach((filePath, rank) => {
      const line = browsed.text.split('\n').find(entry => entry.includes(filePath));
      expect(line).toContain(`#${rank + 1}`);
    });
    expect(browsed.text).toContain(firstLine);
    expect(browsed.text).toContain(secondLine);
    expect(browsed.text).not.toContain('Match fields:');
    expect(browsed.text).not.toContain('Match terms:');
    expect(ranked.text).toContain('Match fields:');
    expect(ranked.text).not.toContain(secondLine);
  });

  it('applies one bounded limit to the whole browse result', () => {
    const canopy: Canopy = {
      ...GRAPH_CANOPY,
      files: Object.fromEntries(Array.from({ length: 101 }, (_, i) => [
        `src/example-${i}.ts`, { featureId: i % 2 ? 'engine' : undefined },
      ])),
    };

    expect(buildQuery(canopy, {}, { browse: true }).matchedPaths).toHaveLength(40);
    expect(buildQuery(canopy, {}, { browse: true, limit: 5 }).matchedPaths).toHaveLength(5);
    expect(buildQuery(canopy, {}, { browse: true, limit: 500 }).matchedPaths).toHaveLength(100);
  });
});

describe('buildQuery lifecycle disclosure', () => {
  beforeEach(() => vi.useFakeTimers().setSystemTime(new Date(2026, 6, 9, 12)));
  afterEach(() => vi.useRealTimers());

  function mark(overrides: Partial<LifecycleMark> = {}): LifecycleMark {
    return {
      id: 'LM-001',
      type: 'review_needed',
      reason: 'Validate the selected contract before reuse.',
      createdAt: '2026-07-01T12:00:00Z',
      createdBy: { role: 'human', name: 'reviewer' },
      ...overrides,
    };
  }

  function fixture(marks: LifecycleMark[]): Canopy {
    return {
      version: 1,
      repoRoot: '',
      lastModifiedAt: '2026-07-01T12:00:00Z',
      files: {
        'docs/legacy.md': {
          title: 'Legacy contract',
          status: 'superseded',
          lifecycleMarks: marks,
        },
      },
      features: {},
    };
  }

  it('labels superseded search results and shows due reason and successors at low detail', () => {
    const canopy = fixture([mark({
      type: 'superseded',
      reviewAfter: '2026-07-09',
      supersededBy: ['docs/current.md'],
      retrievalTreatment: 'exclude_by_default',
    })]);
    const before = JSON.stringify(canopy);
    const result = buildQuery(canopy, {}, { search: 'legacy', detail: 1 });

    expect(result.text).toContain('docs/legacy.md [SUPERSEDED]');
    expect(result.text).toContain('REVIEW DUE superseded [LM-001]');
    expect(result.text).toContain('Validate the selected contract before reuse.');
    expect(result.text).toContain('Successors: docs/current.md');
    // Disclosure does not implement retrieval-treatment exclusion or mutate the source.
    expect(result.matchedPaths).toEqual(['docs/legacy.md']);
    expect(JSON.stringify(canopy)).toBe(before);
  });

  it('shows expired and open review-needed marks while keeping resolved marks hidden', () => {
    const result = buildQuery(fixture([
      mark({ type: 'temporary_contract', expiresAt: '2026-07-08' }),
      mark({ id: 'LM-002', reason: 'Check an assumption without a scheduled date.' }),
      mark({ id: 'LM-003', state: 'resolved', reason: 'Resolved observation.' }),
    ]), {}, { detail: 2 });

    expect(result.text).toContain('EXPIRED temporary contract [LM-001]');
    expect(result.text).toContain('expired after 2026-07-08');
    expect(result.text).toContain('OPEN review needed [LM-002]');
    expect(result.text).toContain('Check an assumption without a scheduled date.');
    expect(result.text).not.toContain('LM-003');
    expect(result.text).not.toContain('Resolved observation.');
  });

  it('discloses lifecycle on connected results without changing selection or order', () => {
    const canopy: Canopy = {
      ...GRAPH_CANOPY,
      files: {
        ...GRAPH_CANOPY.files,
        'src/b.ts': {
          ...GRAPH_CANOPY.files['src/b.ts'],
          status: 'superseded',
          lifecycleMarks: [mark({ type: 'superseded', supersededBy: ['src/replacement.ts'] })],
        },
      },
    };
    const result = buildQuery(canopy, { feature: 'engine' }, { detail: 2 });

    expect(result.text).toContain('src/b.ts [SUPERSEDED]');
    expect(result.text).toContain('OPEN superseded [LM-001]');
    expect(result.text).toContain('Successors: src/replacement.ts');
    expect(result.matchedPaths).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('bounds marks, prose and successors with an explicit route to full context', () => {
    const result = buildQuery(fixture(Array.from({ length: 6 }, (_, i) => mark({
      id: `LM-${i + 1}`,
      reason: 'Long review explanation. '.repeat(30),
      supersededBy: ['docs/current.md', 'docs/alternate.md', 'docs/third.md'],
    }))), {}, { detail: 1 });

    expect(result.text.match(/!! Lifecycle:/g)).toHaveLength(2);
    expect(result.text).toContain('Successors: docs/current.md, docs/alternate.md (+1 more; use context)');
    expect(result.text).toContain('4 more lifecycle marks; use context for this file');
    expect(result.text).not.toContain('docs/third.md');
    expect(result.text).not.toContain('Long review explanation. '.repeat(10));
  });

  it('reports malformed lifecycle metadata rather than treating it as absent', () => {
    const canopy = fixture([]);
    canopy.files['docs/legacy.md'].lifecycleMarks = { unexpected: true } as any;
    const result = buildQuery(canopy, {}, { detail: 1 });

    expect(result.text).toContain('INVALID lifecycle mark');
    expect(result.text).toContain('lifecycle_marks must be an array');
  });
});
