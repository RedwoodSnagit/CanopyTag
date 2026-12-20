import { namesTodo } from './todo-ids';
import type { WorkspaceRow } from './workspace';

/** A named, curated route to existing records. Only these fields cross into the view. */
export interface ReviewFile {
  path: string;
  title: string;
  detail: string;
  line?: number;
}
export interface Experience {
  name: string;
  title: string;
  status: string;
  by: string;
  summary: string;
  action: string;
  prompt: string;
  note: string;
  evidence: string[];
  section: string;
  current: boolean;
  files: string[];
  tasks: { scope: string; id: string; title: string }[];
  links: { from: string; to: string; line?: number }[];
  linkTitle?: string;
  impact?: string;
  limit?: string;
  showPreviews?: boolean;
  chart?: {
    label: string;
    caption?: string;
    bars: { value: number; label: string; detail?: string; color?: string }[];
  };
}
export interface FeatureReviewData {
  name: string;
  owner: string;
  group: string;
  summary: string;
  reference: string;
  updates?: string[];
  referenceState?: 'matched' | 'unverified' | 'changed' | 'unavailable';
  hold?: string;
  steps: Experience[];
  files: Record<string, ReviewFile>;
  previews: { name: string; available: boolean }[];
}

type ReviewOrigin = { kind: 'path'; path: string } | { kind: 'project'; scope: string; id: string; aliases?: string[] };

// Resolve against the entire workspace so filtering cannot hide a competing alias.
export function reviewTaskRow(guide: FeatureReviewData, ref: { scope: string; id: string }, rows: WorkspaceRow[]) {
  const matches = rows.filter(({ owner, task, project }) => owner.id === guide.owner && task.kind === 'project' &&
    (task.scope === ref.scope || project?.aliases?.includes(ref.scope)) && namesTodo(task, ref.id));
  return matches.length === 1 ? matches[0] : undefined;
}

export interface ReviewLink {
  index: number;
  name: string;
  relation: 'task' | 'file' | 'dependency';
  verified: boolean;
}

// Reverse only authored edges. A shared dependency carries no decision to its consumers.
export function reviewLinks(guide: FeatureReviewData, owner: string, origin: ReviewOrigin, rows?: WorkspaceRow[]): ReviewLink[] {
  if (guide.owner !== owner) return [];
  const path = origin.kind === 'path' ? origin.path.replaceAll('\\', '/') : undefined;
  const keys = path && Object.keys(guide.files).filter(key => guide.files[key].path === path);
  if (origin.kind === 'path' && (!keys || keys.length !== 1)) return [];
  const results: ReviewLink[] = [];
  guide.steps.forEach((step, index) => {
    const base = {index, name: step.name};
    if (origin.kind === 'project') {
      if (step.tasks.some(t => {
        if (!rows) return t.scope === origin.scope && namesTodo(origin, t.id);
        const match = reviewTaskRow(guide, t, rows);
        return match?.task.scope === origin.scope && match.task.id === origin.id;
      })) {
        results.push({...base, relation:'task', verified:step.current});
      }
      return;
    }
    if (!keys) return;
    const [key] = keys;
    const verified = step.current && Boolean(guide.files[key].line);
    if (step.files.includes(key)) {
      results.push({...base, relation:'file', verified});
      return;
    }
    const edges = step.links.filter(l => l.from === key || l.to === key);
    if (edges.length) results.push({...base, relation:'dependency',
      verified: verified && edges.every(l => l.line && guide.files[l.from].line && guide.files[l.to].line)});
  });
  return results.sort((a,b) => Number(a.relation === 'dependency') - Number(b.relation === 'dependency'));
}
