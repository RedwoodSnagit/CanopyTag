import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'node:os';
import path from 'path';
import { readCanopy, readSettings, readArchive, writeCanopy, ensureCommentIds } from '../lib/canopy';
import { createRecordId, TRACKABLE_RECORD_ID } from '../lib/record-id';

let TEST_DIR: string;
let TEST_CANOPY: string;
let TEST_SETTINGS: string;
let TEST_ARCHIVE: string;

beforeEach(() => {
  TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'canopytag-metadata-test-'));
  TEST_CANOPY = path.join(TEST_DIR, 'canopy.json');
  TEST_SETTINGS = path.join(TEST_DIR, 'settings.json');
  TEST_ARCHIVE = path.join(TEST_DIR, 'canopy_archive.json');
});

afterEach(() => {
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
});

describe('readCanopy', () => {
  it('returns empty canopy when file does not exist', () => {
    const canopy = readCanopy(path.join(TEST_DIR, 'nope.json'));
    expect(canopy.version).toBe(1);
    expect(canopy.files).toEqual({});
    expect(canopy.features).toEqual({});
    expect(canopy.projects).toEqual({});
  });

  it('reads existing canopy and converts to camelCase', () => {
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({
      version: 1,
      repo_root: '/test',
      last_modified_at: '2026-01-01T00:00:00Z',
      files: {
        'test.py': {
          summary: 'A test file',
          authority_level: 'guideline',
        }
      },
      features: {}
    }));
    const canopy = readCanopy(TEST_CANOPY);
    expect(canopy.files['test.py']).toBeDefined();
    expect(canopy.repoRoot).toBe('/test');
  });

  it('reads lifecycle marks from snake_case and preserves them on write', () => {
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({
      version: 1,
      repo_root: '/test',
      last_modified_at: '2026-07-01T00:00:00Z',
      files: {
        'docs/alpha.md': {
          lifecycle_marks: [{
            id: 'LM-001',
            type: 'temporary_contract',
            reason: 'Private alpha contract.',
            created_at: '2026-07-01T00:00:00Z',
            created_by: { role: 'human', name: 'reviewer' },
            review_after: '2026-07-08',
            expires_at: '2026-07-15',
            temporal_dependence: 'date_bound',
            retrieval_treatment: 'include_with_warning',
          }],
        },
      },
      features: {},
    }));

    const canopy = readCanopy(TEST_CANOPY);
    const lifecycleMark = canopy.files['docs/alpha.md'].lifecycleMarks?.[0];
    expect(lifecycleMark).toMatchObject({
      id: 'LM-001',
      createdAt: '2026-07-01T00:00:00Z',
      reviewAfter: '2026-07-08',
      temporalDependence: 'date_bound',
      retrievalTreatment: 'include_with_warning',
    });

    writeCanopy(TEST_CANOPY, canopy);
    const raw = JSON.parse(fs.readFileSync(TEST_CANOPY, 'utf-8'));
    expect(raw.files['docs/alpha.md'].lifecycle_marks[0]).toMatchObject({
      created_at: '2026-07-01T00:00:00Z',
      review_after: '2026-07-08',
      temporal_dependence: 'date_bound',
      retrieval_treatment: 'include_with_warning',
    });
    expect(raw.files['docs/alpha.md'].lifecycleMarks).toBeUndefined();
  });

  it('preserves malformed lifecycle metadata for tolerant readers to report', () => {
    const malformed = { unexpected: ['raw', 42, null] };
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({
      version: 1,
      files: { 'docs/broken.md': { lifecycle_marks: malformed } },
      features: {},
    }));

    const canopy = readCanopy(TEST_CANOPY);
    expect((canopy.files['docs/broken.md'] as any).lifecycleMarks).toEqual(malformed);

    writeCanopy(TEST_CANOPY, canopy);
    const raw = JSON.parse(fs.readFileSync(TEST_CANOPY, 'utf-8'));
    expect(raw.files['docs/broken.md'].lifecycle_marks).toEqual(malformed);
  });

  it('reads canopy files with a UTF-8 BOM', () => {
    fs.writeFileSync(TEST_CANOPY, '\uFEFF' + JSON.stringify({
      version: 1,
      repo_root: '',
      last_modified_at: '',
      files: {},
      features: {},
    }));

    expect(() => readCanopy(TEST_CANOPY)).not.toThrow();
    expect(readCanopy(TEST_CANOPY).version).toBe(1);
  });
});

describe('readCanopy validation', () => {
  it('accepts a well-formed canopy file', () => {
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({
      version: 1, repo_root: '/test', last_modified_at: '', files: {}, features: {}
    }));
    expect(() => readCanopy(TEST_CANOPY)).not.toThrow();
  });

  it('throws when version is missing', () => {
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({ files: {}, features: {} }));
    expect(() => readCanopy(TEST_CANOPY)).toThrow(/version/);
  });

  it('throws when version is a string', () => {
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({ version: '1', files: {}, features: {} }));
    expect(() => readCanopy(TEST_CANOPY)).toThrow(/version/);
  });

  it('throws when files is null', () => {
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({ version: 1, files: null, features: {} }));
    expect(() => readCanopy(TEST_CANOPY)).toThrow(/files/);
  });

  it('throws when files is an array', () => {
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({ version: 1, files: [1, 2, 3], features: {} }));
    expect(() => readCanopy(TEST_CANOPY)).toThrow(/files/);
  });

  it('throws when features is a non-object', () => {
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({ version: 1, files: {}, features: 'bad' }));
    expect(() => readCanopy(TEST_CANOPY)).toThrow(/features/);
  });

  it('defaults features to {} when absent', () => {
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({
      version: 1, repo_root: '/test', last_modified_at: '', files: {}
    }));
    const canopy = readCanopy(TEST_CANOPY);
    expect(canopy.features).toEqual({});
  });

  it('defaults projects to {} and rejects a malformed project collection', () => {
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({ version: 1, files: {}, features: {} }));
    expect(readCanopy(TEST_CANOPY).projects).toEqual({});
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({ version: 1, files: {}, features: {}, projects: [] }));
    expect(() => readCanopy(TEST_CANOPY)).toThrow(/projects/);
  });

  it('defaults scope sets to {} and rejects a malformed scope collection', () => {
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({ version: 1, files: {}, features: {} }));
    expect(readCanopy(TEST_CANOPY).scopeSets).toEqual({});
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({
      version: 1, files: {}, features: {}, scope_sets: [],
    }));
    expect(() => readCanopy(TEST_CANOPY)).toThrow(/scope_sets/);
  });

  it('allows extra unknown top-level keys', () => {
    fs.writeFileSync(TEST_CANOPY, JSON.stringify({
      version: 1, files: {}, features: {}, custom_field: 'hello'
    }));
    expect(() => readCanopy(TEST_CANOPY)).not.toThrow();
  });
});

describe('metadata JSON readers', () => {
  it('reads settings files with a UTF-8 BOM', () => {
    fs.writeFileSync(TEST_SETTINGS, '\uFEFF' + JSON.stringify({
      archive_retention: '30d',
    }));

    expect(readSettings(TEST_SETTINGS).archiveRetention).toBe('30d');
  });

  it('reads archive files with a UTF-8 BOM', () => {
    fs.writeFileSync(TEST_ARCHIVE, '\uFEFF' + JSON.stringify({
      version: 1,
      items: [],
    }));

    expect(readArchive(TEST_ARCHIVE).version).toBe(1);
  });
});

describe('writeCanopy', () => {
  it('writes canopy as snake_case JSON and drops the legacy last_modified_at', () => {
    writeCanopy(TEST_CANOPY, {
      version: 1,
      repoRoot: '/test',
      lastModifiedAt: '2026-01-01T00:00:00Z',
      files: {},
      features: {},
    });
    const raw = JSON.parse(fs.readFileSync(TEST_CANOPY, 'utf-8'));
    expect(raw.repo_root).toBe('/test');
    expect(raw.last_modified_at).toBeUndefined();
  });

  it('round-trips project fields and project-owned TODOs through snake_case', () => {
    writeCanopy(TEST_CANOPY, {
      version: 1,
      repoRoot: '',
      lastModifiedAt: '',
      files: {},
      features: {},
      projects: {
        'PRJ-001': {
          id: 'PRJ-001',
          name: 'Context layer',
          status: 'active',
          featureIds: ['core'],
          openQuestions: ['UI boundary?'],
          createdAt: '2026-08-20T00:00:00Z',
          createdBy: { role: 'agent', name: 'ChatGPT 5.6 Sol' },
          todos: [{
            id: 'RT-010', text: 'Dogfood it', priority: 3, status: 'open',
            createdAt: '2026-08-20T00:00:00Z', createdBy: 'human',
          }],
        },
      },
    });

    const raw = JSON.parse(fs.readFileSync(TEST_CANOPY, 'utf-8'));
    expect(raw.projects['PRJ-001'].feature_ids).toEqual(['core']);
    expect(raw.projects['PRJ-001'].open_questions).toEqual(['UI boundary?']);
    expect(raw.projects['PRJ-001'].created_at).toBe('2026-08-20T00:00:00Z');
    expect(raw.projects['PRJ-001'].featureIds).toBeUndefined();
    expect(readCanopy(TEST_CANOPY).projects?.['PRJ-001'].todos?.[0].createdAt)
      .toBe('2026-08-20T00:00:00Z');
  });

  it('round-trips authored scope IDs and member roles through snake_case', () => {
    writeCanopy(TEST_CANOPY, {
      version: 1,
      repoRoot: '',
      lastModifiedAt: '',
      files: {},
      features: {},
      scopeSets: {
        production_candidate: {
          name: 'Production candidate',
          description: 'Release-facing routes',
          members: [
            { path: 'src/app.ts', kind: 'file', role: 'entrypoint' },
            { path: 'docs', kind: 'directory', role: 'canonical_document' },
          ],
        },
      },
    });

    const raw = JSON.parse(fs.readFileSync(TEST_CANOPY, 'utf-8'));
    expect(raw.scope_sets.production_candidate.members).toEqual([
      { path: 'src/app.ts', kind: 'file', role: 'entrypoint' },
      { path: 'docs', kind: 'directory', role: 'canonical_document' },
    ]);
    expect(readCanopy(TEST_CANOPY).scopeSets?.production_candidate.name)
      .toBe('Production candidate');
  });
});

describe('writeCanopy atomic write', () => {
  it('does not leave .tmp files behind after a successful write', () => {
    writeCanopy(TEST_CANOPY, {
      version: 1,
      repoRoot: '/test',
      lastModifiedAt: '2026-01-01T00:00:00Z',
      files: {},
      features: {},
    });
    expect(fs.existsSync(TEST_CANOPY)).toBe(true);
    expect(fs.existsSync(TEST_CANOPY + '.tmp')).toBe(false);
  });
});

describe('record IDs', () => {
  it('generates independent IDs and retains the kind prefix', () => {
    for (const kind of ['RT', 'RC', 'PRJ', 'AM', 'AR'] as const) {
      const first = createRecordId(kind);
      const second = createRecordId(kind);
      expect(first).toMatch(TRACKABLE_RECORD_ID);
      expect(first.startsWith(kind + '-X')).toBe(true);
      expect(first).toHaveLength(kind.length + 12);  // "-X" and 10 hex characters
      expect(first).not.toBe(second);
    }
  });

  it('accepts numbered IDs and the 10-character form, and nothing longer or shorter', () => {
    for (const id of ['RT-7', 'RT-XA0B1C2D3E4', 'PRJ-XFFFFFFFFFF']) expect(id).toMatch(TRACKABLE_RECORD_ID);
    for (const id of ['RT-XA0B1C2D3E4F5A6B7C8D9', 'RT-XA0B1C2', 'RT-Xa0b1c2d3e4']) expect(id).not.toMatch(TRACKABLE_RECORD_ID);
  });

  it('repairs missing legacy comment IDs without changing existing IDs', () => {
    const canopy = {
      version: 1, repoRoot: '', lastModifiedAt: '', features: {}, commentIdHighWater: 8,
      files: { 'a.py': { comments: [
        { id: 'RC-003', text: 'Existing', createdAt: '', author: 'human' as const },
        { text: 'Missing an ID', createdAt: '', author: 'human' as const },
      ] } },
    };
    ensureCommentIds(canopy);
    expect(canopy.files['a.py'].comments.map(comment => comment.id)).toEqual(['RC-003', 'RC-009']);
  });
});
