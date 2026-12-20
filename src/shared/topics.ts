import { isInactiveTodoStatus } from './types';
import type { WorkspaceData, WorkspaceFile, WorkspaceOwner, WorkspaceRow } from './workspace';
import type { FeatureReviewData } from './feature-review';

export interface Topic {
  name: string;
  owner?: string;
  featureId?: string;
}

const words = (value = '') => value.replace(/([a-z])([A-Z])/g, '$1 $2')
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Callers supply only files from the question's owner and primary feature.
// Broad feature tags and fragments of longer words are poor evidence.
export function questionHints<T>(text: string, broad: string[], primary: (tag: string) => boolean,
  files: T[], fileTags: (file: T) => string[]) {
  const phrase = ' ' + words(text) + ' ';
  return files.flatMap(file => {
    const tags = fileTags(file).filter(tag => !broad.includes(tag) && !primary(tag) &&
      words(tag).length >= 3 && phrase.includes(' ' + words(tag) + ' '));
    return tags.length ? [{ file, tags }] : [];
  }).sort((a, b) => b.tags.length - a.tags.length || b.tags.join(' ').length - a.tags.join(' ').length).slice(0, 4);
}

// Only follow paths from an existing review. Match whole path segments,
// and keep a missing import visible as an unverified reference.
export function relatedSteps(guide: FeatureReviewData, topic: Topic) {
  const name = words(topic.name);
  if (!name || topic.featureId || (topic.owner && topic.owner !== guide.owner)) return [];
  return guide.steps.flatMap((step,index) => {
    const links = step.links.filter(link => [link.from,link.to].some(key =>
      guide.files[key]?.path.split('/').some(part => words(part) === name)));
    return links.length ? [{step,index,links}] : [];
  });
}

// Treat a phrase as a discovery aid. Keep each match's provenance and never
// propagate a mention to the other tasks or files in the same project.
export function topicReview(view: WorkspaceData, rows: WorkspaceRow[], topic: Topic, mapsOnly: boolean) {
  const needle = words(topic.name);
  const exact = (value?: string) => !!needle && words(value) === needle;
  const mentions = (value?: string) => !!needle && (' ' + words(value) + ' ').includes(' ' + needle + ' ');
  const owners = view.owners.filter(o => !o.issue && (!topic.owner || o.id === topic.owner));
  const outline = !mapsOnly && !topic.featureId && view.outline &&
    owners.some(o => o.id === view.outline?.owner) ? view.outline : undefined;
  const area = outline?.areas.find(a => a.name.toLowerCase() === topic.name.toLowerCase());
  const routes = new Set(area?.routes);
  const routed = (owner: WorkspaceOwner, key?: string) =>
    !!key && owner.id === outline?.owner && routes.has(key);
  const primary = (id?: string) => topic.featureId ? id === topic.featureId : exact(id);
  const features = owners.flatMap(owner => owner.features.flatMap(feature => {
    const match = primary(feature.id) || (!topic.featureId && exact(feature.name)) ? 'Feature'
      : routed(owner, feature.id) ? 'Owner route'
      : topic.featureId ? '' : feature.tags.some(exact) ? 'Tag'
      : [feature.name, feature.description, ...feature.openQuestions].some(mentions) ? 'Mention' : '';
    return match ? [{ owner, feature, match }] : [];
  }));
  const featureLink = (owner: WorkspaceOwner, id?: string) => primary(id) || features.some(f =>
    f.owner === owner && f.match === 'Feature' && f.feature.id === id);
  const tasks = rows.flatMap(row => {
    const { owner, task, cards } = row;
    if (!owners.includes(owner)) return [];
    const match = row.features.some(id => featureLink(owner, id)) ? 'Feature'
      : topic.featureId && task.tags.includes(topic.featureId) ? 'Tag'
      : topic.featureId ? ''
      : task.tags.some(exact) ? 'Tag'
      : cards.some(c => c.tags.some(exact)) ? 'File tag'
      : routed(owner, task.id) || routed(owner, task.scope) || row.features.some(id => routed(owner, id)) ? 'Owner route'
      : task.paths.some(mentions) ? 'Path'
      : [task.text, ...task.questions].some(mentions) ? 'Mention'
      : task.decisions.some(d => [d.question, d.choice, d.words].some(mentions)) ? 'Decision text'
      : task.evidence.some(e => mentions(e.summary)) ? 'Receipt text' : '';
    return match ? [{ row, match }] : [];
  }).sort((a,b) => Number(isInactiveTodoStatus(a.row.task.status)) - Number(isInactiveTodoStatus(b.row.task.status)));
  const files = owners.flatMap(owner => {
    const found = new Map<string, { owner: WorkspaceOwner; path: string; card?: WorkspaceFile; match: string; via?: string }>();
    const cards = new Map(owner.files.map(file => [file.path, file]));
    const add = (path: string, match: string, via?:string) => {
      if (match && !found.has(path)) found.set(path, { owner, path, card: cards.get(path), match, via });
    };
    for (const f of features) {
      if (f.owner === owner && f.match === 'Feature' && f.feature.canonicalFile) add(f.feature.canonicalFile, 'Start here');
    }
    for (const file of owner.files) {
      if (featureLink(owner,file.feature)) add(file.path,'Feature');
    }
    // Expand only an exact feature, only one hop and never across owner roots.
    // These neighbors do not inherit membership or contribute their TODOs.
    for (const seed of [...found.values()]) {
      if (seed.card?.status === 'suppressed') continue;
      for (const edge of seed.card?.related ?? []) add(edge.path,edge.relation ?? 'Related',seed.path);
    }
    for (const card of owner.files) {
      add(card.path, featureLink(owner, card.feature) ? 'Feature' : topic.featureId ? ''
        : card.tags.some(exact) ? 'Tag' : routed(owner, card.feature) ? 'Owner route'
        : mentions(card.path) ? 'Path' : [card.title, card.summary].some(mentions) ? 'Mention' : '');
    }
    for (const f of features) {
      if (f.owner === owner && f.feature.canonicalFile) add(f.feature.canonicalFile, 'Feature reference');
    }
    for (const { row } of tasks) {
      if (owner === row.owner) row.task.paths.forEach(path => add(path, 'Task path'));
    }
    return [...found.values()].sort((a,b) => Number(a.card?.status === 'suppressed') - Number(b.card?.status === 'suppressed'));
  });
  // A tag in a question suggests inspection points, never an answer. Exclude
  // broad feature tags and incidental mentions of an unrelated feature.
  const questions = [
    ...features.filter(f => f.match === 'Feature').flatMap(({owner,feature}) => feature.openQuestions.map(text => {
      const hints = questionHints(text, feature.tags, primary, files, file =>
        file.owner === owner && file.card?.feature === feature.id && file.card.status !== 'suppressed'
          ? file.card.tags : []);
      return {text, source: owner.id + ' / ' + feature.id, hints, row:undefined};
    })),
    ...tasks.flatMap(({row}) => row.task.questions.map(text => ({text, source:reference(row), hints:[], row}))),
  ];
  const decisions = tasks.flatMap(({ row }) => row.task.decisions.map(answer => ({ row, answer })));
  const dependencies = tasks.flatMap(({ row }) => row.task.dependencies.map(link => ({ row, link })));
  const active = tasks.filter(({row}) => !isInactiveTodoStatus(row.task.status));
  const direct = tasks.filter(t => ['Feature','Tag','File tag'].includes(t.match)).length;
  const routedTasks = tasks.filter(t => t.match === 'Owner route').length;
  return { tasks, active, features, files, questions, decisions, dependencies, area, direct, routedTasks,
    mentions: tasks.length - direct - routedTasks,
    receipts: tasks.reduce((total, {row}) => total + row.task.receiptCount, 0) };
}

export const reference = ({owner,task}: WorkspaceRow) => [owner.id,task.kind,task.scope,task.id].join(' / ');
export type Review = ReturnType<typeof topicReview>;
