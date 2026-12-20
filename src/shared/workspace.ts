import type { ActionReceipt, Priority, TodoStatus } from './types';
import { isInactiveTodoStatus } from './types';

export interface WorkspaceProject {
  id: string;
  aliases?: string[];
  name: string;
  status: string;
  description?: string;
  features: string[];
  files: string[];
}
export interface WorkspaceFile {
  path: string;
  status?: string;
  related: { path: string; relation?: string }[];
  feature?: string;
  summary?: string;
  title?: string;
  tags: string[];
  comments: number;
}
export interface WorkspaceTask {
  id: string;
  aliases?: string[];
  kind: 'file' | 'project';
  scope: string;
  text: string;
  status: TodoStatus;
  priority: Priority;
  tags: string[];
  questions: string[];
  owners: string[];
  paths: string[];
  dependencies: { type: string; taskId: string; reason?: string }[];
  evidence: { summary: string; kind: string; outcome?: string; pulls: string[]; risk?: string }[];
  decisions: NonNullable<ActionReceipt['decision']>[];
  receiptCount: number;
  createdAt: string;
}
export interface WorkspaceOwner {
  id: string;
  checkout: string;
  notice?: string;
  issue?: string;
  revision?: string;
  features: WorkspaceFeature[];
  projects: WorkspaceProject[];
  files: WorkspaceFile[];
  tasks: WorkspaceTask[];
}
export interface WorkspaceFeature {
  id: string;
  name: string;
  description?: string;
  canonicalFile?: string;
  status?: string;
  tags: string[];
  openQuestions: string[];
}
export interface OwnerArea {
  name: string;
  evidence: string;
  check: string;
  routes: string[];
}
export interface WorkspaceData {
  outline?: { owner: string; reference: string; areas: OwnerArea[] };
  outlineIssue?: string;
  feature?: import('./feature-review').FeatureReviewData;
  featureIssue?: string;
  name: string;
  readAt: string;
  owners: WorkspaceOwner[];
}

export function taskKey(owner: string, task: WorkspaceTask) {
  return JSON.stringify([owner, task.kind, task.scope, task.id, task.createdAt]);
}

export function workspaceRows(view: WorkspaceData) {
  return view.owners.flatMap(owner => {
    const projects = new Map(owner.projects.map(project => [project.id, project]));
    const files = new Map(owner.files.map(file => [file.path, file]));
    return owner.tasks.map(task => {
      const project = task.kind === 'project' ? projects.get(task.scope) : undefined;
      const linked = task.kind === 'file' ? owner.projects.filter(p => p.files.includes(task.scope)) : [];
      const cards = task.paths.flatMap(path => files.get(path) ?? []);
      const features = [...new Set([...(project?.features ?? []), ...cards.flatMap(card => card.feature ?? [])])];
      const search = [owner.id, task.id, ...(task.aliases ?? []), task.scope, task.text, ...task.tags, ...task.owners, ...task.questions,
        ...task.paths, project?.name, ...(project?.aliases ?? []), ...linked.flatMap(p => [p.id, p.name, ...(p.aliases ?? [])]), ...features,
        ...cards.flatMap(card => [card.title, card.summary, ...card.tags]),
        ...task.decisions.flatMap(d => [d.question, d.choice, d.words, d.answeredBy])].join(' ').toLowerCase();
      return { key: taskKey(owner.id, task), owner, task, project, linked, cards, features, search };
    });
  }).sort((a,b) => a.task.priority - b.task.priority || a.owner.id.localeCompare(b.owner.id) ||
    a.task.scope.localeCompare(b.task.scope) || a.task.id.localeCompare(b.task.id, undefined, { numeric: true }));
}

export type WorkspaceRow = ReturnType<typeof workspaceRows>[number];

export function inProject(row: WorkspaceRow, id: string) {
  return [row.project, ...row.linked].some(p => p?.id === id || p?.aliases?.includes(id));
}

export function matchTask({ task, search }: WorkspaceRow, priority: string, status: string, scope: string, query: string) {
  if (priority && String(task.priority) !== priority) return false;
  if (status === 'active' ? isInactiveTodoStatus(task.status) : status && task.status !== status) return false;
  if (scope === 'decision') {
    if (!task.questions.length && !task.tags.includes('decision') && !task.decisions.length) return false;
  } else if (scope && task.kind !== scope) return false;
  return query.trim().toLowerCase().split(/\s+/).every(word => search.includes(word));
}
