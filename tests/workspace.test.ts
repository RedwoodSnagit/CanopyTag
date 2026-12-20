import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { readWorkspace, registerWorkspace } from '../src/backend/routes/workspace';
import { workspaceRows, matchTask, inProject } from '../src/shared/workspace';

let dir: string, config: string;
const id = 'RT-001';
const item = { id, text: 'Pick layout', created_at: '2026-01-01T00:00:00Z', priority: 1, status: 'open' };
const source = JSON.stringify({ version: 1, files: { 'a/b_test.ts': { comments: [{ text: 'private comment' }],
  feature_id: 'maps', summary: 'Road gradient', todos: [item] } },
  projects: { 'PRJ-001': { id: 'PRJ-001', status: 'paused', name: 'Places', files: ['a/b_test.ts'], todos: [{ ...item, priority: 2,
    owned_paths: ['a/b_test.ts'], receipts: [{ kind: 'decision', decision: { question: 'Which?',
      choice: 'First', words: 'Prefer the atlas', answered_by: 'Reviewer', answered_at: '2026-01-01T10:00:00Z' } }] }] } } });
const file = (owner: string) => path.join(dir, owner, 'canopytag', 'canopy.json');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-workspace-'));
  const owners = ['north','south'].map(id => {
    fs.mkdirSync(path.dirname(file(id)), { recursive: true });
    fs.writeFileSync(file(id), source);
    return { id, root: path.join(dir,id), notice: 'Check current holds' };
  });
  config = JSON.stringify({ name: 'Sample', owners });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it('projects existing cards and receipts without a review file, source text or private session details', () => {
  const data = JSON.parse(source);
  data.features = { maps: { name: 'Maps', canonical_file: 'a/b_test.ts', open_questions: ['Round up?'] } };
  const card = data.files['a/b_test.ts'];
  card.status = 'suppressed';
  card.related_files = ['ab.ts', { path:'z.ts', relation:'doc-for' }];
  const task = data.projects['PRJ-001'].todos[0];
  task.dependencies = [{ type:'related', task_id:'OTHER' }];
  task.receipts.push({ kind:'change', summary:'Revised maps', outcome:'recorded', actor:{ session:'private-session' },
    resources:[{kind:'pull_request',ref:'#42'},{kind:'command',ref:'private-command'}] });
  fs.writeFileSync(file('north'),JSON.stringify(data));
  const view = readWorkspace(config);
  const owner = view.owners[0];
  expect(view.feature).toBeUndefined();
  expect(owner.features[0]).toMatchObject({id:'maps',canonicalFile:'a/b_test.ts',openQuestions:['Round up?']});
  expect(owner.files[0]).toMatchObject({status:'suppressed',related:[{path:'ab.ts'},{path:'z.ts',relation:'doc-for'}]});
  const project = owner.tasks.find(t=>t.kind==='project')!;
  expect(project.dependencies[0].taskId).toBe('OTHER');
  expect(project.evidence).toEqual([{kind:'change',summary:'Revised maps',outcome:'recorded',pulls:['#42']}]);
  expect(project.decisions).toHaveLength(1);
  expect(JSON.stringify(view)).not.toMatch(/private-command|private-session|private comment/);
});

it('limits the optional owner review to the selected table and tolerates missing or ambiguous sources', () => {
  const index = path.join(dir,'areas.md');
  const table = ['## Work by feature','','| Area | Current evidence | Recommended next check | Routes |',
    '| --- | --- | --- | --- |','| Maps | [Study](secret.md) | Try a small screen. | PRJ-001 |','',
    '## Other','secret text'].join('\n');
  const read = (reference='areas.md') => readWorkspace(JSON.stringify({...JSON.parse(config),
    outline:{ owner:'north',root:dir,reference }}));
  expect(read().outlineIssue).toBeTruthy();
  fs.writeFileSync(index,table);
  expect(read().outline?.areas).toEqual([{name:'Maps',evidence:'Study',check:'Try a small screen.',routes:['PRJ-001']}]);
  expect(JSON.stringify(read())).not.toContain('secret');
  expect(read('../areas.md').outlineIssue).toBeTruthy();
  fs.writeFileSync(index,table+'\n'+table);
  expect(read().outlineIssue).toBeTruthy();
  expect(workspaceRows(read())).toHaveLength(4);
});

it('keeps both scopes across owners, filters original annotations, decision words, holds and priority', () => {
  const view = readWorkspace(config);
  const rows = workspaceRows(view);
  expect(rows).toHaveLength(4);
  expect(new Set(rows.map(r => r.key)).size).toBe(4);
  expect(rows.filter(r => r.owner.id === 'south' && inProject(r, 'PRJ-001')).map(r => r.task.kind)).toEqual(['file', 'project']);
  expect(rows.filter(r => matchTask(r, '1', 'active', 'file', 'gradient maps north'))).toHaveLength(1);
  const decisions = rows.filter(r => matchTask(r, '2', 'active', 'decision', 'atlas south'));
  expect(decisions).toHaveLength(1);
  expect(decisions[0].project?.status).toBe('paused');
  expect(decisions[0].cards[0].path).toBe('a/b_test.ts');
  expect(JSON.stringify(view)).not.toContain('private comment');
  expect(JSON.stringify(view)).not.toContain(JSON.stringify(dir).slice(1,-1));
  expect(fs.readFileSync(file('north'),'utf8')).toBe(source);
});

it('re-reads sources and explicitly marks a missing or invalid map', () => {
  fs.unlinkSync(file('north'));
  fs.writeFileSync(file('south'), '{"version":1,"files":{},"files":{}}');
  expect(readWorkspace(config).owners.every(o => o.issue)).toBe(true);
  fs.writeFileSync(file('north'), source);
  expect(workspaceRows(readWorkspace(config))).toHaveLength(2);
  fs.writeFileSync(file('south'), source.replace(JSON.stringify([item]),JSON.stringify([item,item])));
  expect(readWorkspace(config).owners[1].issue).toBeTruthy();
  const c = JSON.parse(config);
  c.owners[1].root = c.owners[0].root;
  expect(() => readWorkspace(JSON.stringify(c))).toThrow(/Duplicate/);
});

it('requires operator opt-in, loopback and a same-origin request and ignores browser paths', async () => {
  const off = Fastify(), on = Fastify();
  registerWorkspace(off, '127.0.0.1');
  expect((await off.inject('/api/workspace')).statusCode).toBe(404);
  expect(() => registerWorkspace(Fastify(), '0.0.0.0', config)).toThrow(/loopback/);
  registerWorkspace(on, '127.0.0.1', config);
  const headers = { 'sec-fetch-site': 'same-origin', 'x-canopy-workspace': 'read' };
  expect((await on.inject('/api/workspace')).statusCode).toBe(403);
  expect((await on.inject({url:'/api/workspace', headers: {...headers, host: 'example.org'}})).statusCode).toBe(403);
  const response = await on.inject({url:'/api/workspace?root=/elsewhere', headers});
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.json().owners.map((o: { id: string }) => o.id)).toEqual(['north','south']);
  await on.close();
  await off.close();
});
