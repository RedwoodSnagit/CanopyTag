import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readCanopy, writeCanopy } from '../lib/canopy.js';
import { listActivity, getStagedSuggestionPreview, readAgentManifest, reviewAgentManifestEntry, writeAgentManifest } from '../lib/agent-manifest.js';
import { handleAddComment, handleAddProject, handleAnnotate, handleRenameTag, handleStageSuggestion, handleUpdateProject } from '../../mcp/tools/writes.js';

let tmpDir: string;
let canopyPath: string;
let manifestPath: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-activity-'));
  const canopyDir = path.join(tmpDir, 'canopytag');
  fs.mkdirSync(canopyDir, { recursive: true });
  canopyPath = path.join(canopyDir, 'canopy.json');
  manifestPath = path.join(canopyDir, 'agent_manifest.json');

  fs.writeFileSync(canopyPath, JSON.stringify({
    version: 1,
    repo_root: tmpDir,
    last_modified_at: '2026-04-01T00:00:00Z',
    files: {
      'src/auth.ts': {
        summary: 'Original auth module',
        tags: ['auth', 'backend'],
        comments: [],
      },
    },
    features: {},
  }, null, 2));
});

afterEach(() => {
  const resolved = path.resolve(tmpDir);
  if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith('ct-activity-')) {
    throw new Error('Refusing to remove an unexpected test directory');
  }
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
});

describe('reviewAgentManifestEntry', () => {
  it('applies a staged card patch and append operations while retaining unrelated metadata and attribution', () => {
    const file = 'src/auth.ts';
    handleStageSuggestion(canopyPath, manifestPath, {
      file, summary: 'Proposed summary', comment: 'Supporting evidence', todo_text: 'Follow through',
      agent_name: 'Test Model',
    });
    const id = readAgentManifest(manifestPath).entries[0].id;
    const canopy = readCanopy(canopyPath);
    canopy.files[file].tags = ['later-unrelated-tag'];
    writeCanopy(canopyPath, canopy);

    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, { id, action: 'agree' })).toThrow('Apply or Dismiss');
    const preview = getStagedSuggestionPreview(canopyPath, manifestPath, id);
    expect(preview).toMatchObject({ canApply: true, changes: [
      { field: 'summary', before: 'Original auth module', after: 'Proposed summary' },
      { field: 'New comment', after: 'Supporting evidence' },
      { field: 'New TODO', after: { text: 'Follow through' } },
    ] });
    const entry = reviewAgentManifestEntry(canopyPath, manifestPath, {
      id, action: 'apply', token: preview.token, reviewer: { role: 'human', name: 'Reviewer' },
    });
    expect(entry).toMatchObject({ status: 'agreed', applied: true, reviewer: { name: 'Reviewer' } });
    expect(readCanopy(canopyPath).files[file]).toMatchObject({
      summary: 'Proposed summary', tags: ['later-unrelated-tag'],
      comments: [{ text: 'Supporting evidence', author: { name: 'Test Model' } }],
      todos: [{ text: 'Follow through', priority: 3, createdBy: { name: 'Test Model' } }],
    });
    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, { id, action: 'apply' })).toThrow('no available');
  });

  it('blocks a stale staged patch and lets a reviewer dismiss it', () => {
    const file = 'src/auth.ts';
    handleStageSuggestion(canopyPath, manifestPath, { file, summary: 'Proposed summary' });
    const id = readAgentManifest(manifestPath).entries[0].id;
    const canopy = readCanopy(canopyPath);
    canopy.files[file].summary = 'Later human summary';
    writeCanopy(canopyPath, canopy);
    expect(getStagedSuggestionPreview(canopyPath, manifestPath, id)).toMatchObject({ canApply: false });
    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, { id, action: 'apply' })).toThrow('changed since staging');
    expect(reviewAgentManifestEntry(canopyPath, manifestPath, { id, action: 'dismiss' }))
      .toMatchObject({ status: 'rejected', applied: false });
    expect(readCanopy(canopyPath).files[file].summary).toBe('Later human summary');
  });

  it('requires previewing current values for a legacy suggestion already marked agreed', () => {
    const file = 'src/auth.ts';
    writeAgentManifest(manifestPath, { version: 1, entries: [{
      id: 'AM-001', file, status: 'agreed', applied: false, kind: 'suggestion', author: 'agent',
      createdAt: '2026-04-01', proposal: { summary: 'Legacy proposal' },
    }] });
    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, { id: 'AM-001', action: 'apply' })).toThrow('Refresh the preview');
    const preview = getStagedSuggestionPreview(canopyPath, manifestPath, 'AM-001');
    const canopy = readCanopy(canopyPath);
    canopy.files[file].summary = 'Edited after preview';
    writeCanopy(canopyPath, canopy);
    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, { id: 'AM-001', action: 'apply', token: preview.token }))
      .toThrow('Refresh the preview');
    const refreshed = getStagedSuggestionPreview(canopyPath, manifestPath, 'AM-001');
    reviewAgentManifestEntry(canopyPath, manifestPath, { id: 'AM-001', action: 'apply', token: refreshed.token });
    expect(readCanopy(canopyPath).files[file].summary).toBe('Legacy proposal');
  });

  it('reads agent manifests with a UTF-8 BOM', () => {
    fs.writeFileSync(manifestPath, '\uFEFF' + JSON.stringify({
      version: 1,
      entries: [],
    }));

    expect(() => readAgentManifest(manifestPath)).not.toThrow();
    expect(readAgentManifest(manifestPath).version).toBe(1);
  });

  it('rejects an annotate entry by restoring the previous values', () => {
    handleAnnotate(canopyPath, {
      file: 'src/auth.ts',
      summary: 'Updated by agent',
      tags: ['auth', 'security'],
    });

    const manifest = readAgentManifest(manifestPath);
    const entry = manifest.entries[0];
    expect(entry.kind).toBe('annotate');

    reviewAgentManifestEntry(canopyPath, manifestPath, {
      id: entry.id,
      action: 'reject',
    });

    const canopy = readCanopy(canopyPath);
    expect(canopy.files['src/auth.ts'].summary).toBe('Original auth module');
    expect(canopy.files['src/auth.ts'].tags).toEqual(['auth', 'backend']);

    const updatedManifest = readAgentManifest(manifestPath);
    expect(updatedManifest.entries[0].status).toBe('rejected');
  });

  it('refuses an older annotation rejection without changing either file', () => {
    handleAnnotate(canopyPath, { file: 'src/auth.ts', summary: 'First edit', tags: ['security'] });
    const entry = readAgentManifest(manifestPath).entries[0];
    handleAnnotate(canopyPath, { file: 'src/auth.ts', tags: ['security', 'reviewed-later'] });
    const metadataBefore = fs.readFileSync(canopyPath, 'utf8');
    const manifestBefore = fs.readFileSync(manifestPath, 'utf8');

    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, {
      id: entry.id, action: 'reject',
    })).toThrow('src/auth.ts.tags changed afterward');
    expect(fs.readFileSync(canopyPath, 'utf8')).toBe(metadataBefore);
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe(manifestBefore);
  });

  it('restores reviewed fields while preserving unrelated later annotations', () => {
    handleAnnotate(canopyPath, { file: 'src/auth.ts', summary: 'First edit' });
    const entry = readAgentManifest(manifestPath).entries[0];
    const canopy = readCanopy(canopyPath);
    canopy.files['src/auth.ts'].lastReviewed = '2026-10-01';
    writeCanopy(canopyPath, canopy);

    reviewAgentManifestEntry(canopyPath, manifestPath, { id: entry.id, action: 'reject' });
    expect(readCanopy(canopyPath).files['src/auth.ts']).toMatchObject({
      summary: 'Original auth module', lastReviewed: '2026-10-01',
    });
  });

  it('does not recreate a removed card when its old annotation is rejected', () => {
    handleAnnotate(canopyPath, { file: 'src/auth.ts', summary: 'First edit' });
    const entry = readAgentManifest(manifestPath).entries[0];
    const canopy = readCanopy(canopyPath);
    delete canopy.files['src/auth.ts'];
    writeCanopy(canopyPath, canopy);
    const metadataBefore = fs.readFileSync(canopyPath, 'utf8');
    const manifestBefore = fs.readFileSync(manifestPath, 'utf8');

    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, {
      id: entry.id, action: 'reject',
    })).toThrow('changed afterward');
    expect(fs.readFileSync(canopyPath, 'utf8')).toBe(metadataBefore);
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe(manifestBefore);
  });

  it('rejects an unchanged tag rename across all affected cards', () => {
    const canopy = readCanopy(canopyPath);
    canopy.files['src/session.ts'] = { tags: ['auth', 'session'] };
    writeCanopy(canopyPath, canopy);
    handleRenameTag(canopyPath, { old_tag: 'auth', new_tag: 'identity' });
    const entry = readAgentManifest(manifestPath).entries[0];

    reviewAgentManifestEntry(canopyPath, manifestPath, { id: entry.id, action: 'reject' });
    expect(readCanopy(canopyPath).files['src/auth.ts'].tags).toEqual(['auth', 'backend']);
    expect(readCanopy(canopyPath).files['src/session.ts'].tags).toEqual(['auth', 'session']);
  });

  it('preflights every tag-rename target before restoring any cards', () => {
    const canopy = readCanopy(canopyPath);
    canopy.files['src/session.ts'] = { tags: ['auth', 'session'] };
    writeCanopy(canopyPath, canopy);
    handleRenameTag(canopyPath, { old_tag: 'auth', new_tag: 'identity' });
    const entry = readAgentManifest(manifestPath).entries[0];
    handleAnnotate(canopyPath, { file: 'src/session.ts', tags: ['identity', 'session', 'later'] });
    const metadataBefore = fs.readFileSync(canopyPath, 'utf8');
    const manifestBefore = fs.readFileSync(manifestPath, 'utf8');

    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, {
      id: entry.id, action: 'reject',
    })).toThrow('src/session.ts.tags changed afterward');
    expect(fs.readFileSync(canopyPath, 'utf8')).toBe(metadataBefore);
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe(manifestBefore);
  });

  it('marks an entry fixed and leaves a human improvement comment', () => {
    handleAnnotate(canopyPath, {
      file: 'src/auth.ts',
      summary: 'Updated by agent',
    });

    const manifest = readAgentManifest(manifestPath);
    const entry = manifest.entries[0];

    reviewAgentManifestEntry(canopyPath, manifestPath, {
      id: entry.id,
      action: 'fix',
      note: 'Keep the auth summary, but mention session expiry behavior.',
    });

    const canopy = readCanopy(canopyPath);
    const comments = canopy.files['src/auth.ts'].comments ?? [];
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({
      text: 'Keep the auth summary, but mention session expiry behavior.',
      type: 'improvement',
    });

    const updatedManifest = readAgentManifest(manifestPath);
    expect(updatedManifest.entries[0]).toMatchObject({
      status: 'fixed',
      reviewNote: 'Keep the auth summary, but mention session expiry behavior.',
    });
  });

  it('compares pending fields without writing and rechecks changes after the list was read', () => {
    const file = 'src/auth.ts';
    handleAnnotate(canopyPath, { file, summary: 'One' });
    handleAnnotate(canopyPath, { file, tags: ['api'] });
    handleAnnotate(canopyPath, { file, summary: 'Two' });
    const before = [canopyPath, manifestPath].map(p => fs.readFileSync(p, 'utf8'));
    const entries = listActivity(canopyPath, manifestPath);
    expect(entries.map(e => e.comparison?.state)).toEqual(['changed', 'matches', 'matches']);
    expect(entries[0].comparison?.reason).toContain('summary changed');
    expect([canopyPath, manifestPath].map(p => fs.readFileSync(p, 'utf8'))).toEqual(before);
    handleAnnotate(canopyPath, { file, tags: ['later'] });
    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, {
      id: entries[1].id, action: 'reject',
    })).toThrow('tags changed');
    expect(readCanopy(canopyPath).files[file].tags).toEqual(['later']);
    reviewAgentManifestEntry(canopyPath, manifestPath, { id: entries[2].id, action: 'reject' });
    expect(readCanopy(canopyPath).files[file].summary).toBe('One');
    expect(listActivity(canopyPath, manifestPath)[0].comparison?.state).toBe('matches');
    expect(fs.readFileSync(manifestPath, 'utf8')).not.toContain('"comparison"');
  });

  it('keeps staged, reviewed and ambiguous entries out of the reversible set', () => {
    const file = 'src/auth.ts';
    handleAddComment(canopyPath, { file, text: 'Original' });
    handleStageSuggestion(canopyPath, manifestPath, { file, summary: 'Later' });
    const manifest = readAgentManifest(manifestPath);
    expect(listActivity(canopyPath, manifestPath)[1].comparison).toBeUndefined();
    const { id } = manifest.entries[0];
    manifest.entries.push({ ...manifest.entries[0] });
    writeAgentManifest(manifestPath, manifest);
    expect(listActivity(canopyPath, manifestPath)[0].comparison?.state).toBe('duplicate');
    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, { id, action: 'agree' })).toThrow('Duplicate');
    manifest.entries.pop();
    writeAgentManifest(manifestPath, manifest);
    reviewAgentManifestEntry(canopyPath, manifestPath, { id, action: 'agree' });
    expect(listActivity(canopyPath, manifestPath)[0].comparison).toBeUndefined();
  });

  it('keeps missing snapshots visible without offering a destructive action', () => {
    handleAnnotate(canopyPath, { file: 'src/auth.ts', summary: 'Saved' });
    const manifest = readAgentManifest(manifestPath);
    const entry = manifest.entries[0];
    delete entry.undo;
    writeAgentManifest(manifestPath, manifest);
    expect(listActivity(canopyPath, manifestPath)[0].comparison?.state).toBe('unavailable');
    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, { id: entry.id, action: 'reject' }))
      .toThrow('No reversible snapshot');
    expect(readAgentManifest(manifestPath).entries[0].status).toBe('pending');
  });

  it('checks linked follow-ups and removes only the unchanged comment', () => {
    const file = 'src/auth.ts';
    handleAddComment(canopyPath, { file, text: 'Keep' });
    handleAddComment(canopyPath, { file, text: 'Remove' });
    const canopy = readCanopy(canopyPath);
    const commentId = canopy.files[file].comments![0].id!;
    canopy.files[file].todos = [{ id: 'RT-001', text: 'Investigate', priority: 2, status: 'open',
      createdAt: '2026-12-13', createdBy: 'agent', sourceComment: { file, commentId, createdAt: canopy.files[file].comments![0].createdAt! } }];
    writeCanopy(canopyPath, canopy);
    const [keep, remove] = listActivity(canopyPath, manifestPath);
    expect(keep.comparison?.state).toBe('blocked');
    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, { id: keep.id, action: 'reject' }))
      .toThrow('linked TODOs');
    expect(remove.comparison?.state).toBe('matches');
    reviewAgentManifestEntry(canopyPath, manifestPath, { id: remove.id, action: 'reject' });
    expect(readCanopy(canopyPath).files[file].comments?.map(c => c.text)).toEqual(['Keep']);
  });

  it.each(['edited', 'duplicated', 'missing'])('keeps a comment safe when %s when rejecting creation', state => {
    handleAddComment(canopyPath, { file: 'src/auth.ts', text: 'Initial note' });
    const { id } = readAgentManifest(manifestPath).entries[0];
    const canopy = readCanopy(canopyPath);
    const comments = canopy.files['src/auth.ts'].comments!;
    if (state === 'edited') comments[0].text = 'A later correction';
    if (state === 'duplicated') comments.push({ ...comments[0] });
    if (state === 'missing') comments.pop();
    writeCanopy(canopyPath, canopy);
    const before = [canopyPath, manifestPath].map(p => fs.readFileSync(p, 'utf8'));
    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, { id, action: 'reject' }))
      .toThrow('changed after creation');
    expect([canopyPath, manifestPath].map(p => fs.readFileSync(p, 'utf8'))).toEqual(before);
  });

  it('marks comment activity agreed without mutating the canopy', () => {
    handleAddComment(canopyPath, {
      file: 'src/auth.ts',
      text: 'Potential logout race here.',
      type: 'finding',
    });

    const manifest = readAgentManifest(manifestPath);
    const entry = manifest.entries[0];

    reviewAgentManifestEntry(canopyPath, manifestPath, {
      id: entry.id,
      action: 'agree',
    });

    const canopy = readCanopy(canopyPath);
    expect(canopy.files['src/auth.ts'].comments).toHaveLength(1);

    const updatedManifest = readAgentManifest(manifestPath);
    expect(updatedManifest.entries[0].status).toBe('agreed');
  });

  it('rejects a project update by restoring only its reviewed fields', () => {
    handleAddProject(canopyPath, { id: 'PRJ-001', name: 'Context layer', files: ['src/auth.ts'], agent_name: 'ChatGPT 5.6 Sol' });
    let manifest = readAgentManifest(manifestPath);
    reviewAgentManifestEntry(canopyPath, manifestPath, { id: manifest.entries[0].id, action: 'agree' });

    handleUpdateProject(canopyPath, {
      project: 'PRJ-001', status: 'paused', open_questions: ['UI boundary?'], agent_name: 'ChatGPT 5.6 Sol',
    });
    manifest = readAgentManifest(manifestPath);
    reviewAgentManifestEntry(canopyPath, manifestPath, { id: manifest.entries[1].id, action: 'reject' });

    expect(readCanopy(canopyPath).projects?.['PRJ-001']).toMatchObject({ status: 'active' });
    expect(readCanopy(canopyPath).projects?.['PRJ-001'].openQuestions).toBeUndefined();
  });

  it('refuses to reject project creation after the project changed', () => {
    handleAddProject(canopyPath, { id: 'PRJ-001', name: 'Context layer', agent_name: 'ChatGPT 5.6 Sol' });
    const manifest = readAgentManifest(manifestPath);
    const canopy = readCanopy(canopyPath);
    canopy.projects!['PRJ-001'].description = 'A later human change.';
    writeCanopy(canopyPath, canopy);

    expect(() => reviewAgentManifestEntry(canopyPath, manifestPath, {
      id: manifest.entries[0].id,
      action: 'reject',
    })).toThrow('changed after creation');
    expect(readAgentManifest(manifestPath).entries[0].status).toBe('pending');
  });
});
