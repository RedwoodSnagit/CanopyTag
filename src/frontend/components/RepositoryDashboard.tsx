import { useEffect, useMemo, useRef, useState } from 'react';
import { dashboardEntries, dashboardLists, lists, type Entry, type List } from '../lib/dashboard';
import { useWorkspace } from '../stores/workspace';
import { AssessmentPanel } from './Assessment';
import { questionHints } from '../../shared/topics';

const shapes = {
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  layers: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  back: 'M20 12H4m6-6-6 6 6 6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h5',
  link: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  chevron: 'M9 5l7 7-7 7',
  work: 'M9 6h12M9 12h12M9 18h12M2 6l1.5 1.5L6 4.5M2 12l1.5 1.5 2.5-3M2 18l1.5 1.5 2.5-3',
  check: 'M3 12l6 6L21 6',
  question: 'M9 9a3 3 0 1 1 5 2.2l-2 1.6v1M12 17h.01M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',
  chart: 'M4 20v-7M10 20V5m6 15V9m5 11V3',
};

function Icon({ name }: { name: keyof typeof shapes }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={shapes[name]} /></svg>;
}

function LinkedFile({ path, label, open }: { path: string; label?: string; open: (path: string) => void }) {
  return <button className="db-link" title={path} onClick={() => open(path)}>
    <Icon name="file" /><span>{path}</span>{label && <small>{label}</small>}<Icon name="chevron" />
  </button>;
}

function ReviewDialog({ entry, close }: { entry: Entry; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const target = dialog.current!;
    target.showModal();
    return () => target.close();
  }, []);
  return <dialog ref={dialog} className="db-review" aria-label="Review evidence"
    onCancel={close} onKeyDown={e => e.stopPropagation()}>
    <div className="db-line"><b>{entry.source} {entry.task?.id}</b>
      <button onClick={close} className="db-secondary">Close</button>
    </div>
    <AssessmentPanel target={{ file: entry.file?.path, project: entry.project?.id, todo: entry.task?.id }}
      version={entry} tasks={entry.task ? undefined : entry.file?.todos} />
  </dialog>;
}

function Inspector({ entry, open, filterTag, back }: {
  entry: Entry; open: (path: string) => void; filterTag: (tag: string) => void; back: () => void;
}) {
  const { task, file, project, feature, receipt, tags } = entry;
  const { openProject, openProjectGraph, viewMode, index } = useWorkspace();
  const [reviewing, setReviewing] = useState(false);
  useEffect(() => {
    if (viewMode !== 'overview') setReviewing(false);
  }, [viewMode]);
  const target = file?.path ?? feature?.canonicalFile;
  const answer = receipt?.decision;
  const sources = new Set(project?.files ?? []);
  for (const link of entry.linkedFiles) sources.delete(link.path);
  const hints = useMemo(() => feature ? questionHints(entry.title, feature.tags ?? [],
    tag => tag === entry.featureId, index, candidate =>
      candidate.featureId === entry.featureId ? candidate.tags : []) : [], [entry, feature, index]);
  const related = file?.relatedFiles ?? [];
  return <>
    <button className="db-return" onClick={back}><Icon name="back" /> Back to results</button>
    <div className="db-line">
      <strong className="db-kicker">{answer ? 'Recorded decision' : entry.list === 'Questions' ? 'Open question' :
        task ? 'Task details' : 'File details'}</strong>
      {task && <code>{task.id}</code>}
    </div>
    <h3>{entry.title}</h3>
    {task && <div className="db-meta">
      <b className={'db-priority p' + task.priority}>P{task.priority}</b>
      {task.status.replace('_', ' ')} {task.difficulty && <span>· D{task.difficulty}</span>}
      {!!task.receipts?.length && <span>· {task.receipts.length} {task.receipts.length === 1 ? 'receipt' : 'receipts'}</span>}
    </div>}
    {answer && <blockquote>“{answer.words}”<small>{answer.answeredBy} · {answer.answeredAt.slice(0, 10)}</small></blockquote>}
    {task && entry.list !== 'Work' && <p>{task.text}</p>}
    {task?.whyNow && <p>{task.whyNow}</p>}
    <div className="db-source">
      <div className="db-line"><strong className="db-kicker">{project ? 'Project' : feature ? 'Feature' : 'File'}</strong>
        {project && <small>Parent · {project.status}</small>}
        {file && <small>{file.status ?? file.kind}</small>}
      </div>
      <b>{project?.name ?? feature?.name ?? file?.title ?? file?.path}</b>
      {target && target !== file?.title && (file?.title || feature) && <code>{target}</code>}
      <p>{file?.summary ?? project?.stateLine?.outcome ?? project?.description}</p>
      {project && <p>Check readiness and dependencies in Projects.</p>}
      {file?.lastReviewed && <small>Annotations reviewed {file.lastReviewed.slice(0, 10)}</small>}
      {tags.length > 0 && <div className="db-tags">{tags.map(t => <button key={t} onClick={() => filterTag(t)}
        title={'Show records tagged ' + t}>#{t}</button>)}</div>}
      <div className="db-actions">
        {(file || (project && task)) && <button className="db-secondary" onClick={() => setReviewing(true)}>Assess {task ? 'task' : 'file'}</button>}
        {target && <button className={feature ? 'db-secondary' : 'db-primary'} onClick={() => open(target)}>
          {feature ? 'Open feature entry point' : 'Open in Explorer'} <Icon name="arrow" /></button>}
        {project && <>
          <button className="db-primary" onClick={() => openProject(project.id)}>Open project <Icon name="arrow" /></button>
          <button className="db-secondary" onClick={() => openProjectGraph(project.id)}>Task graph</button>
        </>}
      </div>
    </div>
    {related.length > 0 && <div className="db-links"><h4><Icon name="link" />Related files <small>{related.length}</small></h4>
      {related.map((r, i) => <LinkedFile path={r.path} key={i} label={r.relation} open={open} />)}
    </div>}
    {hints.length > 0 && <div className="db-links"><h4><Icon name="link" />Suggested by matching tags</h4>
      {hints.map(({ file: candidate, tags }) => <button key={candidate.path} className="db-link"
        title={candidate.path} onClick={() => open(candidate.path)}>
        <Icon name="file" /><span>{candidate.title ?? candidate.path}<small className="block">{tags.join(' · ')}</small></span>
        <Icon name="chevron" />
      </button>)}
    </div>}
    {entry.linkedFiles.length > 0 && <div className="db-links"><h4><Icon name="link" />Task files</h4>
      {entry.linkedFiles.map(link => <LinkedFile key={link.path} path={link.path} label={link.featureId} open={open} />)}
    </div>}
    {!!task?.ownedPaths?.length && <div className="db-links"><h4>Task scope</h4>
      {task.ownedPaths.map(path => <div key={path}><code>{path}</code></div>)}
    </div>}
    {sources.size > 0 && <div className="db-links"><h4><Icon name="folder" />Project files</h4>
      {[...sources].map(path => <LinkedFile key={path} path={path} open={open} />)}
    </div>}
    {reviewing && viewMode === 'overview' && <ReviewDialog entry={entry} close={() => setReviewing(false)} />}
  </>;
}

function Activity() {
  const { analytics, setViewMode } = useWorkspace();
  const recent = Object.entries(analytics?.daily ?? {}).sort(([a], [b]) => a.localeCompare(b)).slice(-14);
  const max = Math.max(1, ...recent.map(([, day]) => day.uniqueFilesAccessed));
  return <button className="db-activity" onClick={() => setViewMode('analytics')}>
    <span className="db-line"><strong><Icon name="chart" />Agent activity</strong><Icon name="arrow" /></span>
    {recent.length ? <>
      <span className="db-bars">{recent.map(([date, day]) =>
        <i key={date} title={date + ' · ' + day.uniqueFilesAccessed + ' files'}
          style={{ height: (day.uniqueFilesAccessed / max) * 100 + '%' }} />)}</span>
      <small>Files per recorded day<br />Through {recent.at(-1)![0]}</small>
    </> : <small>No daily counts available</small>}
  </button>;
}

const icons = { Work: 'work', Questions: 'question', Decisions: 'check', Files: 'file' } as const;
const captions = {
  Work: 'Check parent status before acting',
  Questions: 'From features, projects and active tasks',
  Decisions: 'Human answers on current records, including completed tasks',
  Files: 'Indexed and annotated paths',
};
const empty = { feature: '', query: '', priority: '', unreviewed: false, history: false };

// Keep query, selection and list scroll while the owner view is open. App keys
// this subtree by checkout so nothing carries over to a different repository.
export default function RepositoryDashboard({ visible }: { visible: boolean }) {
  const { index, features, projects, selectFile, setViewMode, openProject } = useWorkspace();
  const [filters, setFilters] = useState(empty);
  const [list, setList] = useState<List>('Work');
  const [selected, setSelected] = useState('');
  const [details, setDetails] = useState(false);
  const [limit, setLimit] = useState(50);
  const results = useRef<HTMLDivElement>(null);
  const inspector = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const entries = useMemo(() => dashboardEntries(index, features, projects), [index, features, projects]);
  const groups = useMemo(() => dashboardLists(entries, filters), [entries, filters]);
  const rows = groups[list];
  const current = rows.find(row => row.key === selected) ?? rows[0];
  const counts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const file of index) if (file.featureId) counts.set(file.featureId, (counts.get(file.featureId) ?? 0) + 1);
    return counts;
  }, [index]);
  const featureRows = Object.entries(features);
  const feature = features[filters.feature];
  const activeProjects = projects.filter(({ project }) => project.status !== 'done');
  const filtering = !!(filters.feature || filters.query || filters.priority || filters.unreviewed || filters.history);
  useEffect(() => {
    setLimit(50);
    if (results.current) results.current.scrollTop = 0;
  }, [list, filters]);
  useEffect(() => {
    if (inspector.current) inspector.current.scrollTop = 0;
  }, [current?.key]);
  useEffect(() => {
    if (!visible) return;
    function key(event: KeyboardEvent) {
      if (event.key === '/' && event.target === document.body && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        setDetails(false);
        search.current?.focus();
      }
      if (event.key === 'Escape') setDetails(false);
    }
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [visible]);
  function openFile(path: string) {
    void selectFile(path);
    setViewMode('explorer');
  }
  function choose(next: Partial<typeof empty>, tab = list) {
    setSelected('');
    setDetails(false);
    setFilters({ ...filters, ...next, ...(tab !== list && { priority: '', unreviewed: false, history: false }) });
    setList(tab);
  }
  function scope(id: string) {
    choose({ feature: id });
  }
  function show(entry: Entry) {
    setSelected(entry.key);
    setDetails(true);
  }
  return <main className={'db-shell' + (details && current ? ' inspecting' : '')} aria-label="Repository overview">
    <aside className="db-side">
      <div className="db-group">
        <div className="db-section"><strong>Features</strong><small>Files</small></div>
        <button aria-pressed={!filters.feature} onClick={() => scope('')}><Icon name="grid" />All features<small>{index.length}</small></button>
        {featureRows.map(([id, f]) => <button key={id} aria-pressed={filters.feature === id}
          onClick={() => scope(id)} title={f.description ?? f.name}>
          <Icon name="layers" /><span>{f.name}</span><small>{counts.get(id) ?? 0}</small>
        </button>)}
      </div>
      <div className="db-group">
        <div className="db-section"><strong>Projects</strong><small>Open work</small></div>
        {activeProjects.map(({ project: p, openTodoCount }) => <button key={p.id}
          title={p.stateLine?.outcome ?? p.name} onClick={() => openProject(p.id)}>
          <Icon name="folder" /><span>{p.name}{p.status === 'paused' && ' · Paused'}</span><small>{openTodoCount}</small>
        </button>)}
        <button className="db-all" onClick={() => setViewMode('projects')}>Browse projects <Icon name="arrow" /></button>
      </div>
      <Activity />
    </aside>

    <section className="db-center">
      <div className="db-head">
        <div className="db-line">
          <h2>{feature?.name ?? 'Repository overview'}</h2>
          {filtering && <button className="db-clear" onClick={() => choose(empty)}>Clear filters</button>}
        </div>
        <select className="db-scope" value={filters.feature} aria-label="Filter by feature" onChange={e => scope(e.target.value)}>
          <option value="">All features</option>
          {featureRows.map(([id, f]) => <option value={id} key={id}>{f.name}</option>)}
        </select>
        {feature && (feature.description || feature.canonicalFile) &&
          <details className="db-about" key={filters.feature}>
            <summary>Feature description and starting point</summary>
            <p>{feature.description}</p>
            {feature.canonicalFile && <button onClick={() => openFile(feature.canonicalFile!)}>Start at {feature.canonicalFile} →</button>}
          </details>}
        <label className="db-search">
          <Icon name="search" />
          <input ref={search} type="search" aria-label="Search overview" placeholder="Search text, path, ticket or #tag"
            value={filters.query} onChange={e => choose({ query: e.target.value })} />
          {!filters.query && <kbd>/</kbd>}
        </label>
      </div>
      <div role="group" aria-label="Overview lists" className="db-tabs">
        {lists.map(name => <button key={name} aria-pressed={name === list} onClick={() => choose({}, name)}>
          <Icon name={icons[name]} /><span>{name}</span><b>{groups[name].length}</b>
        </button>)}
      </div>
      <div className="db-line db-tools">
        <span>{captions[list]}</span>
        {list === 'Work' && <div className="db-work-filters">
          <select aria-label="Task status" value={filters.history ? 'all' : 'active'} onChange={e => choose({ history: e.target.value === 'all' })}>
            <option value="active">Open + in progress</option>
            <option value="all">All statuses</option>
          </select>
          <select value={filters.priority} onChange={e => choose({ priority: e.target.value })} aria-label="Filter by priority">
          <option value="">All priorities</option>
          {[1,2,3,4,5].map(n => <option value={n} key={n}>P{n}</option>)}
        </select></div>}
        {list === 'Files' && <label><input type="checkbox" checked={filters.unreviewed}
          onChange={e => choose({ unreviewed: e.target.checked })} /> No review date</label>}
      </div>
      <div ref={results} className="db-rows">
        {rows.slice(0, limit).map(row => <button key={row.key} className="db-row" aria-pressed={row === current}
          onClick={() => show(row)}>
          {row.task && list === 'Work' ? <b className={'db-priority p' + row.task.priority}>P{row.task.priority}</b> : <Icon name={icons[list]} />}
          <span className="db-summary">
            <strong>{row.title}</strong>
            <span className="db-row-meta">
              {row.task && <code>{row.task.id}</code>}
              <span title={row.source}>{row.source}</span>
              {row.project && row.project.status !== 'active' && <em>Project {row.project.status}</em>}
              {row.task && row.task.status !== 'open' && <em className={row.task.status === 'done' ? 'db-done' : ''}>
                {row.task.status === 'in_progress' ? 'In progress' : row.task.status}</em>}
              {row.file?.lastReviewed && list === 'Files' && <time>{row.file.lastReviewed.slice(0, 10)}</time>}
              {row.receipt?.decision && <time>{row.receipt.decision.answeredAt.slice(0, 10)}</time>}
            </span>
          </span><Icon name="chevron" />
        </button>)}
        {limit < rows.length && <button className="db-more" onClick={() => setLimit(limit + 50)}>Show more · {rows.length - limit} remaining</button>}
        {!rows.length && <div className="db-empty">
          <h3>{filtering ? 'No matches in this list' : 'No ' + (list === 'Work' ? 'open tasks' : list.toLowerCase()) + ' here'}</h3>
          {filtering && <button className="db-secondary" onClick={() => choose(empty)}>Reset filters</button>}
          {list !== 'Files' && <button className="db-secondary" onClick={() => choose({}, 'Files')}>Browse files <Icon name="arrow" /></button>}
        </div>}
      </div>
    </section>

    <aside className="db-inspector" ref={inspector} aria-label="Selected record">
      {current ? <Inspector key={current.key} entry={current} open={openFile} filterTag={tag => choose({ query: '#' + tag })}
        back={() => setDetails(false)} /> : <div className="db-empty">Select a record to inspect its source.</div>}
    </aside>
  </main>;
}
