import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { importDecisions, buildTodoHistory } from '../src/cli/todos';
import { readCanopy, readRepoArchive } from '../src/backend/lib/canopy';

let dir: string, file: string, manifest: string;
const question = 'Use the compact view?';
const created = '2026-01-01T00:00:00Z';
const answer = { todo_created_at: created, question, choice: 'Compact', words: ' Yes.\nOnly for phones. ',
  answered_by: 'A reviewer', answered_at: '2026-01-02T10:00:00+01:00' };
const row = { project: 'PRJ-001', id: 'RT-001', decision: answer };
const apply = (input: unknown) => importDecisions(file, JSON.stringify(input), 'importer');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'decision-'));
  file = path.join(dir, 'canopy.json');
  manifest = path.join(dir, 'agent_manifest.json');
  const task = { id: row.id, text: question, priority: 2, created_at: created, created_by: 'agent', status: 'open' };
  fs.writeFileSync(file, JSON.stringify({ version: 1, repo_root: '', features: {},
    files: { 'page.ts': { todos: [{ ...task, tags: ['decision'] }] }, 'other.ts': { todos: [task] } },
    projects: { [row.project]: { id: row.project, name: 'Study', status: 'paused',
      todos: [{ ...task, text: 'Choose a design', open_questions: [question] }] } },
  }));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it('records exact words and both times once across scopes, preserving questions, holds and status', async () => {
  const inputs = [row, { id: row.id, file: 'page.ts', decision: answer }];
  await apply(inputs);
  const bytes = () => [file, manifest].map(f => fs.readFileSync(f, 'utf8'));
  const before = bytes();
  await importDecisions(file, JSON.stringify(inputs), 'another-importer');
  expect(bytes()).toEqual(before);
  const c = readCanopy(file), project = c.projects![row.project];
  expect(project.status).toBe('paused');
  expect(project.todos![0]).toMatchObject({ status: 'open', openQuestions: [question] });
  for (const t of [project.todos![0], c.files['page.ts'].todos![0]]) {
    expect(t.receipts).toHaveLength(1);
    expect(t.receipts![0]).toMatchObject({ kind: 'decision', outcome: 'recorded', actor: { name: 'importer' },
      decision: { question, words: answer.words, choice: answer.choice, answeredAt: answer.answered_at, answeredBy: answer.answered_by } });
  }
  expect(JSON.parse(before[1]).entries).toHaveLength(2);
  expect(buildTodoHistory(c, readRepoArchive(file), { id: row.id })).toContain(answer.words);
  await expect(apply({ ...row, decision: { ...answer, words: 'No' } })).rejects.toThrow(/Conflicting/);
  expect(bytes()).toEqual(before);
  await apply({ ...row, decision: { ...answer, choice: 'Full', words: 'Use full', answered_at: '2026-02-20T12:00:00Z' } });
  expect(readCanopy(file).projects![row.project].todos![0].receipts).toHaveLength(2);
});

it.each([
  { ...row, decision: { ...answer, words: ' ' } }, { ...row, decision: { ...answer, answered_at: 'yesterday' } },
  { ...row, decision: { ...answer, todo_created_at: 'other' } }, { ...row, project: 'Study' },
  { ...row, decision: { ...answer, question: 'Something else?' } }, { ...row, status: 'done' },
  { id: row.id, file: 'other.ts', decision: answer }, { id: row.id, decision: answer },
])('refuses an invalid batch atomically (#%#)', async invalid => {
  const before = fs.readFileSync(file, 'utf8');
  await expect(apply([row, invalid])).rejects.toThrow();
  expect(fs.readFileSync(file, 'utf8')).toEqual(before);
  expect(fs.existsSync(manifest)).toBe(false);
});

it('rejects repeated JSON fields before import', async () => {
  await expect(importDecisions(file, '{"choice":1,"choice":2}', 'importer')).rejects.toThrow(/duplicate/i);
});
