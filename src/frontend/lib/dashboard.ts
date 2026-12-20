import { isInactiveTodoStatus } from '../../shared/types';
import type { ActionReceipt, Feature, MergedFileRecord, Project, ProjectSummary, Task } from '../../shared/types';

export const lists = ['Work', 'Questions', 'Decisions', 'Files'] as const;
export type List = typeof lists[number];

interface Owner {
  file?: MergedFileRecord;
  project?: Project;
  featureId?: string;
  feature?: Feature;
}

export interface Entry extends Owner {
  key: string;
  list: List;
  title: string;
  source: string;
  task?: Task;
  receipt?: ActionReceipt;
  tags: string[];
  featureIds: string[];
  linkedFiles: MergedFileRecord[];
}

export function dashboardEntries(index: MergedFileRecord[], features: Record<string, Feature>, projects: ProjectSummary[]) {
  const entries: Entry[] = [];
  const byPath = new Map(index.map(file => [file.path, file]));
  function collect(owner: Owner, tasks: Task[], questions: string[]) {
    const { file, project, featureId, feature } = owner;
    const source = file?.path ?? project?.id ?? featureId!;
    const kind = file ? 'file' : project ? 'project' : 'feature';
    const assigned = project?.featureIds ?? (file?.featureId ? [file.featureId] : featureId ? [featureId] : []);
    function add(list: List, title: string, position: number, task?: Task, receipt?: ActionReceipt) {
      // Match only the task's own paths. A sibling sharing a project can
      // have a different scope. Keep the reason for the match visible.
      const paths = project && task ? new Set([...(task.ownedPaths ?? []),
        ...(task.resources ?? []).filter(r => r.kind === 'file').map(r => r.ref)]) : [];
      const linkedFiles = [...paths].flatMap(path => byPath.get(path) ?? []);
      const featureIds = [...new Set([...assigned, ...linkedFiles.flatMap(f => f.featureId ?? []),
        ...(task?.tags ?? []).filter(tag => Object.hasOwn(features, tag))])];
      entries.push({
        ...owner, list, source, title, task, receipt, featureIds, linkedFiles,
        key: JSON.stringify([kind, source, list, task?.id, receipt?.id, position]),
        tags: [...new Set([...(file?.tags ?? feature?.tags ?? []), ...(task?.tags ?? [])])],
      });
    }
    if (file) add('Files', file.title || file.path.split('/').pop() || file.path, 0);
    questions.forEach((question, i) => add('Questions', question, i));
    for (const task of tasks) {
      add('Work', task.text, 0, task);
      if (!isInactiveTodoStatus(task.status)) {
        task.openQuestions?.forEach((question, i) => add('Questions', question, i, task));
      }
      task.receipts?.forEach((receipt, i) => {
        if (receipt.kind === 'decision' && receipt.decision) {
          add('Decisions', receipt.decision.question, i, task, receipt);
        }
      });
    }
  }
  // Project backlinks are read-time copies. Only their owner contributes records.
  for (const file of index) collect({ file }, file.todos, []);
  for (const { project } of projects) collect({ project }, project.todos ?? [], project.openQuestions ?? []);
  for (const [featureId, feature] of Object.entries(features)) {
    collect({ featureId, feature }, [], feature.openQuestions ?? []);
  }
  return entries;
}

export interface Filters {
  feature: string;
  query: string;
  priority: string;
  history?: boolean;
  unreviewed: boolean;
}

export function dashboardLists(entries: Entry[], filters: Filters) {
  const result: Record<List, Entry[]> = { Work: [], Questions: [], Decisions: [], Files: [] };
  const terms = filters.query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  for (const entry of entries) {
    if (filters.feature && !entry.featureIds.includes(filters.feature)) continue;
    if (entry.list === 'Work' && !filters.history && isInactiveTodoStatus(entry.task!.status)) continue;
    if (entry.list === 'Work' && filters.priority && String(entry.task?.priority) !== filters.priority) continue;
    if (entry.list === 'Files' && filters.unreviewed && entry.file?.lastReviewed) continue;
    if (terms.length) {
      const { task, receipt, file, project, feature } = entry;
      const haystack = [entry.title, entry.source, ...entry.featureIds, file?.title, file?.summary,
        project?.name, feature?.name, task?.text, task?.id, ...(task?.aliases ?? []), ...entry.linkedFiles.map(f => f.path),
        receipt?.decision?.words, receipt?.decision?.choice, receipt?.decision?.answeredBy,
        ...entry.tags].join(' ').toLowerCase();
      if (!terms.every(term => term.startsWith('#')
        ? entry.tags.some(t => t.toLowerCase() === term.slice(1))
        : haystack.includes(term))) continue;
    }
    result[entry.list].push(entry);
  }
  result.Work.sort((a, b) => Number(isInactiveTodoStatus(a.task!.status)) - Number(isInactiveTodoStatus(b.task!.status))
    || a.task!.priority - b.task!.priority || a.source.localeCompare(b.source));
  result.Decisions.sort((a, b) => b.receipt!.decision!.answeredAt.localeCompare(a.receipt!.decision!.answeredAt));
  result.Files.sort((a, b) => a.source.localeCompare(b.source));
  return result;
}
