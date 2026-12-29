import { describe, expect, it } from 'vitest';
import { CATALOGUE_SEARCH_MAX_RESULTS, searchCatalogue } from './catalogue-search';
import type { Canopy, FileCanopy } from './types';

const CREATED_BY = { name: 'test', role: 'human' as const };

function canopyWith(files: Record<string, FileCanopy>): Canopy {
  return {
    version: 1,
    repoRoot: '.',
    lastModifiedAt: '2026-08-01T00:00:00Z',
    files,
    features: {
      hydrology: {
        name: 'Hydrology Engine',
        description: 'Models watershed runoff.',
        tags: ['rivers'],
      },
    },
  };
}

const SEARCH_CANOPY = canopyWith({
  'src/water/model.ts': {
    title: 'Seasonal Water Model',
    summary: 'Estimates sustainable yield from stored water.',
    tags: ['simulation'],
    featureId: 'hydrology',
    todos: [
      {
        id: 'todo-open', text: 'Calibrate groundwater response', priority: 2,
        status: 'open', tags: ['validation'], createdAt: '2026-07-01T00:00:00Z', createdBy: CREATED_BY,
      },
      {
        id: 'todo-done', text: 'Remove obsolete irrigation coefficient', priority: 4,
        status: 'done', createdAt: '2026-06-01T00:00:00Z', createdBy: CREATED_BY,
      },
    ],
    lifecycleMarks: [
      {
        id: 'active', type: 'provisional', reason: 'Pending rainfall validation',
        createdAt: '2026-07-01T00:00:00Z', createdBy: CREATED_BY,
      },
      {
        id: 'resolved', type: 'review_needed', state: 'resolved', reason: 'Legacy drainage concern',
        createdAt: '2026-06-01T00:00:00Z', createdBy: CREATED_BY,
        resolvedAt: '2026-07-01T00:00:00Z',
      },
    ],
    comments: [
      { text: 'Finding: boundary condition is surprising', type: 'finding', author: CREATED_BY, createdAt: '2026-07-01T00:00:00Z' },
      { text: 'Ordinary prose should stay private', type: 'note', author: CREATED_BY, createdAt: '2026-07-01T00:00:00Z' },
    ],
    relatedFiles: ['secret/related-only-neutrino.ts'],
  },
  'docs/recovery.md': {
    title: 'Recovery Guide',
    summary: 'Explains restoration after drought.',
    comments: [
      // Exercise tolerant read support for a legacy warning value.
      { text: 'Warning about sediment buildup', type: 'warning' as any, author: CREATED_BY, createdAt: '2026-07-02T00:00:00Z' },
    ],
  },
});

const OPTIONS = { asOfDate: '2026-08-01' };

describe('searchCatalogue', () => {
  it('keeps question words from crowding out relevant paths under a tight limit', () => {
    const canopy = canopyWith({
      'where/are/the.ts': { title: 'Where are the' },
      'lib/lookup.ts': { summary: 'Ranks candidates by field.' },
    });
    const [first] = searchCatalogue(canopy, 'Where are the candidates?', { ...OPTIONS, limit: 1 });
    expect(first.path).toBe('lib/lookup.ts');
    expect(first.matchedTerms).toEqual(['candidates']);
    expect(searchCatalogue(canopy, 'where/are/the.ts', OPTIONS)[0].path).toBe('where/are/the.ts');
    expect(searchCatalogue(canopy, 'where', OPTIONS)[0].path).toBe('where/are/the.ts');
    expect(searchCatalogue(canopy, 'where are', OPTIONS)[0].path).toBe('where/are/the.ts');
  });

  it.each([
    ['water/model', 'path'],
    ['Seasonal', 'title'],
    ['sustainable', 'summary'],
    ['simulation', 'tags'],
    ['Hydrology', 'feature_name'],
    ['runoff', 'feature_description'],
    ['groundwater', 'todo_text'],
    ['validation', 'todo_tags'],
    ['rainfall', 'lifecycle_reason'],
    ['boundary', 'comments'],
    ['sediment', 'comments'],
  ] as const)('finds %s in the authored %s field', (query, field) => {
    const hits = searchCatalogue(SEARCH_CANOPY, query, OPTIONS);

    expect(hits[0]?.matchedFields).toContain(field);
  });

  it('excludes completed TODOs, resolved lifecycle reasons, ordinary comments, and relationship paths', () => {
    expect(searchCatalogue(SEARCH_CANOPY, 'irrigation', OPTIONS)).toEqual([]);
    expect(searchCatalogue(SEARCH_CANOPY, 'drainage', OPTIONS)).toEqual([]);
    expect(searchCatalogue(SEARCH_CANOPY, 'private', OPTIONS)).toEqual([]);
    expect(searchCatalogue(SEARCH_CANOPY, 'neutrino', OPTIONS)).toEqual([]);
  });

  it('supports prefix matching and typo tolerance only for sufficiently long terms', () => {
    expect(searchCatalogue(SEARCH_CANOPY, 'groundwa', OPTIONS)[0]?.path).toBe('src/water/model.ts');
    expect(searchCatalogue(SEARCH_CANOPY, 'hydrolgy', OPTIONS)[0]?.path).toBe('src/water/model.ts');
    expect(searchCatalogue(SEARCH_CANOPY, 'wtaer', OPTIONS)).toEqual([]);
  });

  it('reports visible matched fields and actual matched terms', () => {
    const [hit] = searchCatalogue(SEARCH_CANOPY, 'hydrology', OPTIONS);

    expect(hit.matchedFields).toEqual(['feature_name']);
    expect(hit.matchedTerms).toContain('hydrology');
  });

  it('indexes a feature description only on its normalized canonical file', () => {
    const canopy = canopyWith({
      'docs/hydrology.md': { featureId: 'hydrology' },
      'src/water/model.ts': { featureId: 'hydrology' },
    });
    canopy.features.hydrology.canonicalFile = '.\\docs\\hydrology.md';

    expect(searchCatalogue(canopy, 'runoff', OPTIONS).map(hit => hit.path))
      .toEqual(['docs/hydrology.md']);
  });

  it('keeps feature names searchable from every member when a canonical file is declared', () => {
    const canopy = canopyWith({
      'docs/hydrology.md': { featureId: 'hydrology' },
      'src/water/model.ts': { featureId: 'hydrology' },
    });
    canopy.features.hydrology.canonicalFile = 'docs/hydrology.md';

    expect(searchCatalogue(canopy, 'Hydrology', OPTIONS).map(hit => hit.path).sort())
      .toEqual(['docs/hydrology.md', 'src/water/model.ts']);
  });

  it('keeps legacy feature-description indexing when no canonical file is declared', () => {
    const canopy = canopyWith({
      'docs/hydrology.md': { featureId: 'hydrology' },
      'src/water/model.ts': { featureId: 'hydrology' },
    });

    expect(searchCatalogue(canopy, 'runoff', OPTIONS).map(hit => hit.path).sort())
      .toEqual(['docs/hydrology.md', 'src/water/model.ts']);
  });

  it('ranks a title match above a lower-boost comment match', () => {
    const canopy = canopyWith({
      'title.md': { title: 'Torque' },
      'comment.md': {
        comments: [{ text: 'Torque', type: 'finding', author: CREATED_BY, createdAt: '2026-07-01T00:00:00Z' }],
      },
    });

    expect(searchCatalogue(canopy, 'torque', OPTIONS).map(hit => hit.path)).toEqual(['title.md', 'comment.md']);
  });

  it('enforces a hard result ceiling even when the caller asks for more', () => {
    const files = Object.fromEntries(
      Array.from({ length: CATALOGUE_SEARCH_MAX_RESULTS + 25 }, (_, index) => [
        `docs/${index}.md`, { summary: 'common catalogue term' },
      ]),
    );

    expect(searchCatalogue(canopyWith(files), 'common', { ...OPTIONS, limit: 1_000 }))
      .toHaveLength(CATALOGUE_SEARCH_MAX_RESULTS);
  });
});
