import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { parseCanopyText } from '../lib/canopy.js';
import { parseMetadataJson } from '../lib/metadata-json.js';
import { bounded, previewBytes, readFeature, reviewSource } from '../lib/feature-review.js';
import { TODO_STATUSES } from '../../shared/types.js';
import type { WorkspaceData, WorkspaceOwner, WorkspaceTask } from '../../shared/workspace.js';

const required = z.string().min(1);
const ownerSchema = z.object({
  id: required, root: required.refine(p => path.isAbsolute(p)), notice: required.optional(),
}).strict();
const outlineSource = z.object({ owner: required, root: required, reference: required }).strict();
const configSchema = z.object({ name: required, owners: z.array(ownerSchema).nonempty(),
  review: reviewSource.optional(), outline: outlineSource.optional() }).strict();
const strings = z.array(z.string()).default([]);
const answer = z.object({ question: required, choice: required, words: required, answeredBy: required, answeredAt: required });
const taskSchema = z.object({
  id: required, aliases: strings, text: required, createdAt: required, status: z.enum(TODO_STATUSES),
  priority: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  tags: strings, openQuestions: strings, ownedPaths: strings,
  owners: z.array(z.union([required, z.object({ role: required, name: z.string().optional() })])).default([]),
  resources: z.array(z.object({ kind: required, ref: required })).default([]),
  dependencies: z.array(z.object({ type: required, taskId: required, reason: z.string().optional() })).default([]),
  receipts: z.array(z.object({ kind: required, decision: answer.optional(), summary: z.string().optional(),
    outcome: z.string().optional(), residualRisk: z.string().optional(),
    resources: z.array(z.object({ kind: required, ref: required })).default([]) })).default([]),
});
const projectSchema = z.object({
  id: required, aliases: strings, name: required, status: required, description: z.string().optional(),
  featureIds: strings, files: strings, todos: z.array(taskSchema).default([]),
});
const fileSchema = z.object({
  title: z.string().optional(), summary: z.string().optional(), featureId: z.string().optional(),
  status: z.string().optional(),
  relatedFiles: z.array(z.union([required.transform(path => ({ path })),
    z.object({ path: required, relation: z.string().optional() })])).default([]),
  tags: strings, comments: z.array(z.unknown()).default([]), todos: z.array(taskSchema).default([]),
});
const featureSchema = z.object({
  name: required, description: z.string().optional(), canonicalFile: z.string().optional(),
  status: z.string().optional(), tags: strings, openQuestions: strings,
});

// An optional existing owner index is independent of guided reviews. Return only
// the named table's display text. Neither Markdown links nor routes are opened.
function readOutline({ owner, root, reference }: z.infer<typeof outlineSource>) {
  const markdown = bounded(root, reference, /\.md$/i, 1_000_000).toString('utf8');
  const sections = markdown.split(/^## /m).slice(1).filter(s => /^Work by feature\r?\n/.test(s));
  if (sections.length !== 1) throw new Error('Ambiguous outline');
  const rows = sections[0].split(/\r?\n/);
  const start = rows.indexOf('| Area | Current evidence | Recommended next check | Routes |');
  if (start < 0 || !/^\|(?: *-+ *\|){4}$/.test(rows[start + 1])) throw new Error('Unexpected outline');
  const names = new Set<string>();
  const areas = [];
  for (const line of rows.slice(start + 2)) {
    if (!line.trim()) break;
    const cells = line.split('|').map(cell => cell.trim());
    if (cells.length !== 6 || cells[0] || cells[5]) throw new Error('Unexpected row');
    const [, name, evidence, check, routes] = cells;
    if (!name || !check || names.has(name.toLowerCase())) throw new Error('Ambiguous area');
    names.add(name.toLowerCase());
    const plain = (text: string) => text.replace(/\[([^\[\]]+)\]\([^()]+\)/g, '$1');
    areas.push({ name, check: plain(check), evidence: plain(evidence),
      routes: routes.split(/\s+/).filter(key => key && key !== '—') });
  }
  if (!areas.length) throw new Error('Missing outline');
  return { owner, reference, areas };
}

// Only the server operator names roots. Never consult a browser path, change
// the selected repo, open linked files or run the web editor's startup sweep.
function projectOwner({ id, root, notice }: z.infer<typeof ownerSchema>): WorkspaceOwner {
  const label = { id, checkout: path.basename(root), notice };
  try {
    const base = fs.realpathSync(root);
    const file = fs.realpathSync(path.join(base, 'canopytag', 'canopy.json'));
    if (path.relative(base, file) !== path.join('canopytag', 'canopy.json')) throw new Error('Redirected source');
    const raw = fs.readFileSync(file, 'utf8');
    const canopy = parseCanopyText(raw);
    const tasks: WorkspaceTask[] = [];
    function collect(kind: WorkspaceTask['kind'], scope: string, items: z.infer<typeof taskSchema>[]) {
      const ids = new Set<string>();
      for (const t of items) {
        if (ids.has(t.id)) throw new Error('Ambiguous task');
        ids.add(t.id);
        const paths = kind === 'file' ? [scope] : [...new Set([...t.ownedPaths,
          ...t.resources.filter(r => r.kind === 'file').map(r => r.ref)])];
        tasks.push({ kind, scope, paths, id: t.id, aliases: t.aliases, createdAt: t.createdAt, text: t.text, priority: t.priority,
          status: t.status, tags: t.tags, questions: t.openQuestions,
          owners: t.owners.map(o => typeof o === 'string' ? o : o.name || o.role),
          receiptCount: t.receipts.length, dependencies: t.dependencies,
          evidence: t.receipts.flatMap(r => r.summary && r.kind !== 'decision' ? [{
            kind: r.kind, summary: r.summary, outcome: r.outcome, risk: r.residualRisk,
            pulls: r.resources.filter(resource => resource.kind === 'pull_request').map(resource => resource.ref),
          }] : []),
          decisions: t.receipts.flatMap(r => r.kind === 'decision' && r.decision ? [r.decision] : []) });
      }
    }
    const projects = Object.entries(canopy.projects ?? {}).map(([key, record]) => {
      const p = projectSchema.parse(record);
      if (p.id !== key) throw new Error('Mismatched project identity');
      collect('project', key, p.todos);
      return { id: key, aliases: p.aliases, name: p.name, status: p.status, files: p.files, features: p.featureIds, description: p.description };
    });
    const files = Object.entries(canopy.files).map(([filePath, record]) => {
      const card = fileSchema.parse(record);
      collect('file', filePath, card.todos);
      return { path: filePath, feature: card.featureId, summary: card.summary, title: card.title,
        tags: card.tags, comments: card.comments.length, status: card.status, related: card.relatedFiles };
    });
    const revision = createHash('sha256').update(raw).digest('hex').slice(0, 12);
    const features = Object.entries(canopy.features ?? {}).map(([id, feature]) => ({ id, ...featureSchema.parse(feature) }));
    return { ...label, revision, projects, files, tasks, features };
  } catch {
    return { ...label, issue: 'Check the owner map for missing, redirected, invalid or ambiguous records.',
      projects: [], files: [], tasks: [], features: [] };
  }
}

export function readWorkspace(config: string): WorkspaceData {
  const { name, owners, review, outline } = configSchema.parse(parseMetadataJson(config, 'workspace'));
  const ids = new Set<string>(), roots = new Set<string>();
  for (const { id, root } of owners) {
    const key = fs.existsSync(root) ? fs.realpathSync(root) : path.resolve(root);
    if (ids.has(id) || roots.has(key)) throw new Error('Duplicate owner or checkout');
    ids.add(id);
    roots.add(key);
  }
  const view: WorkspaceData = { name, readAt: new Date().toISOString(), owners: owners.map(projectOwner) };
  if (outline) {
    try {
      if (!ids.has(outline.owner)) throw new Error('Unknown owner');
      view.outline = readOutline(outline);
    } catch { view.outlineIssue = 'Owner review unavailable. Showing CanopyTag records only.'; }
  }
  if (review) {
    const owner = owners.find(o => o.id === review.owner);
    try {
      if (!owner) throw new Error('Unknown owner');
      view.feature = readFeature(review, owner.root);
    } catch { view.featureIssue = 'Feature guide unavailable. Check its owner and references.'; }
  }
  return view;
}

export function registerWorkspace(app: FastifyInstance, host: string, config?: string) {
  app.get('/api/workspace/enabled', () => ({ enabled: Boolean(config) }));
  if (!config) return;
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') throw new Error('Workspace requires loopback');
  const authorize: import('fastify').preHandlerHookHandler = (request, reply, next) => {
    reply.header('Cache-Control', 'no-store');
    const headers = request.headers;
    if (headers['x-canopy-workspace'] !== 'read' || headers['sec-fetch-site'] !== 'same-origin' ||
        !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(headers.host ?? '')) {
      return reply.code(403).send({ error: 'Use the local Projects view.' });
    }
    next();
  };
  app.get('/api/workspace/preview/:index', { preHandler: authorize }, (request, reply) => {
    const { index } = request.params as { index: string };
    try {
      const { review } = configSchema.parse(parseMetadataJson(config, 'workspace'));
      if (!review || !/^\d+$/.test(index)) return reply.code(404).send();
      const bytes = previewBytes(review, Number(index));
      return reply.header('X-Content-Type-Options', 'nosniff').type('image/png').send(bytes);
    } catch { return reply.code(404).send(); }
  });
  app.get('/api/workspace', { preHandler: authorize }, (_request, reply) => {
    try { return readWorkspace(config); }
    catch { return reply.code(400).send({ error: 'Check the workspace configuration.' }); }
  });
}
