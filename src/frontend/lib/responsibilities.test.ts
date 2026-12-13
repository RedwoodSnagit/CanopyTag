import { describe, expect, it } from 'vitest';
import type { MergedFileRecord } from '../../shared/types';
import { buildResponsibilityIndex } from './responsibilities';

function file(
  path: string,
  metadata: Partial<Pick<MergedFileRecord, 'featureId' | 'tags' | 'relatedFiles'>> = {},
): MergedFileRecord {
  return {
    path,
    extension: '',
    tags: [],
    todos: [],
    comments: [],
    relatedFiles: [],
    openTodoCount: 0,
    projects: [],
    ...metadata,
  };
}

describe('buildResponsibilityIndex', () => {
  it('groups recorded tags across folders and features, preserving tag spelling and repo paths', () => {
    const validator = file('src/auth/validate.ts', { featureId: 'authentication', tags: [' Reviews ', 'Auth', '   '] });
    const checklist = file('docs/billing/checklist.md', { featureId: 'billing', tags: ['reviews', 'Reviews'] });
    const untagged = file('src/log.ts');
    const index = [validator, untagged, checklist];

    const { branches, filesByPath } = buildResponsibilityIndex(index);

    expect(branches).toEqual([
      { tag: 'Auth', files: [validator] },
      { tag: 'reviews', files: [checklist, validator] },
    ]);
    expect(filesByPath.get(untagged.path)).toBe(untagged);
    expect(index.map(record => record.path)).toEqual([validator.path, untagged.path, checklist.path]);
    expect(validator.tags).toEqual([' Reviews ', 'Auth', '   ']);
  });

  it('indexes reverse links, preserves types and missing targets, and skips self or duplicate links', () => {
    const specPath = 'docs/review.md';
    const implementationPath = 'src/review.ts';
    const missingPath = 'tests/removed.test.ts';
    const spec = file(specPath, {
      tags: ['Review'],
      relatedFiles: [
        { path: implementationPath, relation: 'doc-for' },
        { path: implementationPath, relation: 'doc-for', closeness: 5 },
        { path: implementationPath, relation: 'audit-of' },
        { path: specPath },
        { path: '' },
      ],
    });
    const implementation = file(implementationPath, {
      relatedFiles: [{ path: specPath, relation: 'implements' }, { path: missingPath }],
    });

    const { branches, filesByPath, linksByPath } = buildResponsibilityIndex([implementation, spec]);

    expect(branches).toEqual([{ tag: 'Review', files: [spec] }]);
    expect(linksByPath.get(specPath)).toEqual([
      { path: implementationPath, relation: 'implements', direction: 'incoming' },
      { path: implementationPath, relation: 'audit-of', direction: 'outgoing' },
      { path: implementationPath, relation: 'doc-for', direction: 'outgoing' },
    ]);
    expect(linksByPath.get(implementationPath)).toEqual([
      { path: specPath, relation: 'audit-of', direction: 'incoming' },
      { path: specPath, relation: 'doc-for', direction: 'incoming' },
      { path: specPath, relation: 'implements', direction: 'outgoing' },
      { path: missingPath, direction: 'outgoing' },
    ]);
    expect(filesByPath.has(missingPath)).toBe(false);
    expect(linksByPath.has(missingPath)).toBe(false);
  });
});
