import { useEffect, useMemo, useState } from 'react';
import { TODO_STATUSES, type ActionReceipt } from '../../shared/types';
import { inProject, matchTask, workspaceRows, type WorkspaceData, type WorkspaceRow } from '../../shared/workspace';
import { reviewLinks, type FeatureReviewData, type ReviewLink } from '../../shared/feature-review';
import { PRIORITY_COLORS } from '../lib/tokens';
import { Dialog, FeatureReview, Icon } from './FeatureReview';
import { FeaturePicker, TopicReview } from './TopicReview';
import { CanopyLogo } from './CanopyLogo';
import { modes } from './ViewToggle';
import type { Topic } from '../../shared/topics';

const control = 'rounded border border-border bg-surface px-2.5 py-1.5 text-xs text-text-primary';
const label = 'text-[11px] font-semibold uppercase tracking-wider text-text-muted';
const warning = 'border-l-2 border-[var(--color-status-warning-border)] bg-[var(--color-status-warning-bg)] px-3 py-2 text-xs text-[var(--color-status-warning-text)]';
const priorities = [1, 2, 3, 4, 5] as const;
const active = 'bg-surface-hover shadow-[inset_3px_0_0_var(--color-accent)]';

export function Answer({ answer }: { answer: NonNullable<ActionReceipt['decision']> }) {
  return <div className="space-y-1 border-l-2 border-accent pl-3 text-xs">
    <p>{answer.question}</p>
    <strong>{answer.choice}</strong>
    <blockquote className="whitespace-pre-wrap text-text-primary">{answer.words}</blockquote>
    <p className="text-text-muted">{answer.answeredBy} · {answer.answeredAt}</p>
  </div>;
}

type OpenReview = (link: ReviewLink) => void;

function RelatedReview({guide, links, open}: {
  guide: FeatureReviewData; links: ReviewLink[]; open: OpenReview;
}) {
  if (!links.length) return null;
  return <div className="flex flex-wrap items-center gap-2 text-xs" aria-label="Related review" role="group">
    <span className="text-text-secondary">{guide.owner} · {guide.name}</span>
    {links.map(link => <button key={link.index} className={control + ' text-accent'} onClick={() => open(link)}>
      {link.name}{link.relation === 'dependency' && ' · Impact only'}{!link.verified && ' · Check source'} ↗
    </button>)}
  </div>;
}

function TaskDetail({ row, rows, guide, open }: { row: WorkspaceRow; rows: WorkspaceRow[]; guide?: FeatureReviewData; open: OpenReview }) {
  const { owner, task, project, features, cards } = row;
  return <article aria-label="Task details" className="min-w-0 space-y-4 overflow-y-auto bg-surface p-4 text-sm [overflow-wrap:anywhere]">
    <div>
      <div className={label}>Owner record</div>
      <p className="my-1 select-all font-mono text-xs text-accent">{owner.id} / {task.kind} / {task.scope} / {task.id}</p>
      <p className="text-xs text-text-secondary">{owner.checkout} · Map {owner.revision}</p>
    </div>
    {project && <div>
      <p className={label}>Project · {project.status}</p>
      <h3 className="mt-1 font-semibold">{project.name}</h3>
      {project.status === 'paused' && <p className={warning}>Parent paused. Check with the owner before resuming.</p>}
      {project.description && <details className="mt-1 text-xs text-text-secondary"><summary className="cursor-pointer">Purpose</summary>{project.description}</details>}
    </div>}
    {guide && <RelatedReview guide={guide} open={open} links={reviewLinks(guide, owner.id,
      task.kind === 'file' ? {kind:'path',path:task.scope} : {kind:'project',scope:task.scope,id:task.id}, rows)}/>}
    {!!row.linked.length && <div>
      <p className={label}>Projects linking this file</p>
      {row.linked.map(p => <p className="text-xs" key={p.id}>{p.id} · {p.name} · {p.status}</p>)}
    </div>}
    <div>
      <p className={label}>P{task.priority} · {task.status.replace('_', ' ')} · {task.receiptCount} receipts</p>
      <p className="mt-1 whitespace-pre-wrap">{task.text}</p>
      {task.owners.length > 0 && <p className="mt-2 text-xs">Assigned to {task.owners.join(', ')}</p>}
      {task.tags.length > 0 && <p className="mt-1 text-xs text-text-secondary">{task.tags.map(tag => '#' + tag).join('  ')}</p>}
    </div>
    {!!task.questions.length && <div><p className={label}>Open questions</p>{task.questions.map((q,i) => <p key={i}>{q}</p>)}</div>}
    {!!task.decisions.length && <div className="space-y-2"><p className={label}>Recorded answers</p>
      {task.decisions.map((d,i) => <Answer key={i} answer={d} />)}</div>}
    {!!features.length && <p className="text-xs text-text-secondary">Features · {features.join(' · ')}</p>}
    {!!task.paths.length && <div className="space-y-2">
      <p className={label}>{task.kind === 'file' ? 'File annotation' : 'Task paths'}</p>
      {task.paths.map(path => {
        const card = cards.find(c => c.path === path);
        return <div key={path} className="rounded border border-border bg-canvas p-2 text-xs">
          <p className="select-all font-mono text-accent">{path}</p>
          {card?.title && <p className="mt-1 font-semibold">{card.title}</p>}
          {card?.summary && <p className="mt-1">{card.summary}</p>}
          {card && <p className="mt-1 text-text-muted">{card.comments} file comments · {card.tags.join(' · ')}</p>}
        </div>;
      })}
    </div>}
    {!!project?.files.length && <details className="text-xs">
      <summary className="cursor-pointer text-text-secondary">{project.files.length} project files</summary>
      {project.files.map(p => <p key={p} className="mt-1 font-mono">{p}</p>)}
    </details>}
    <p className="border-t border-border pt-3 text-xs text-text-muted">Check the current owner, revision and claims before acting. Edit the original in Repository.</p>
  </article>;
}

export function Workspace({ standalone = false }: { standalone?: boolean }) {
  const [topic,setTopic] = useState<Topic | undefined>(() => {
    if (!standalone) return;
    const params = new URLSearchParams(window.location.hash.split('?')[1]);
    const name = params.get('topic')?.trim(), owner = params.get('owner'), featureId = params.get('feature');
    if (name) return owner && featureId ? {name,owner,featureId} : {name};
  });
  const [panel,setPanel] = useState<'features'|'tools'>();
  const [allTasks,setAllTasks] = useState(false);
  const [mapsOnly,setMapsOnly] = useState(false);
  const [step, setStep] = useState(0);
  const [impactOnly, setImpactOnly] = useState(false);
  const [dark, setDark] = useState(!standalone && document.documentElement.dataset.theme !== 'light');
  const [view, setView] = useState<WorkspaceData>();
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [owner, setOwner] = useState('');
  const [project, setProject] = useState('');
  const [scope, setScope] = useState('');
  const [status, setStatus] = useState('active');
  const [priority, setPriority] = useState('');
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    setError('');
    setView(undefined);
    fetch('/api/workspace', { headers: { 'x-canopy-workspace': 'read' }, cache: 'no-store', signal: abort.signal })
      .then(response => {
        if (!response.ok) throw new Error('Workspace unavailable. Check the local server and its selected repositories.');
        return response.json();
      })
      .then(data => { if (!abort.signal.aborted) setView(data); })
      .catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, [refresh]);
  const rows = useMemo(() => view ? workspaceRows(view) : [], [view]);
  const reload = <button type="button" className={control} onClick={() => setRefresh(n => n+1)}>Refresh</button>;
  if (error) return <div role="alert" className="flex items-center gap-3 p-4 text-sm">{error}{reload}</div>;
  if (!view) return <p className="p-4 text-sm">Reading owner maps…</p>;

  const selectedOwner = view.owners.find(o => o.id === owner);
  const filtered = rows.filter(row => matchTask(row, priority, status, scope, query));
  const scoped = filtered.filter(r => (!owner || owner === r.owner.id) && (!project || inProject(r, project)));
  const chosen = scoped.find(row => row.key === selection) ?? scoped[0];
  const owners = view.owners.filter(o => !o.issue);
  const projects = (selectedOwner ? [selectedOwner] : owners).flatMap(o => o.projects.map(p => ({o, p})));
  const notices = view.owners.filter(o => o.notice && (!owner || o.id === owner));
  const clear = () => { setOwner(''); setProject(''); setQuery(''); setPriority(''); setStatus('active'); setScope(''); };
  const pick = (id: string, projectId = '') => { setOwner(id); setProject(projectId); setSelection(''); };
  const guide = view.feature && owners.some(o => o.id === view.feature?.owner) ? view.feature : undefined;
  const pathLinks = guide && query.trim() && (!owner || owner === guide.owner) && !project ?
    reviewLinks(guide, guide.owner, {kind:'path',path:query.trim()}) : [];
  const openReview: OpenReview = link => {
    choose();
    setStep(link.index);
    setImpactOnly(link.relation === 'dependency');
  };
  const tasks = <section aria-label="Workspace" className="flex h-full min-h-0 flex-col gap-2 overflow-auto text-text-primary">
    {view.featureIssue && <p className={warning}>{view.featureIssue}</p>}
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <h2 className="text-lg font-semibold">{view.name}</h2>
      <span className="text-xs text-text-secondary">{owners.length}/{view.owners.length} repositories · {owners.reduce((n,o) => n+o.projects.length,0)} projects · {rows.length} tasks</span>
      <span className="ml-auto text-xs text-text-muted">Read only · {new Date(view.readAt).toLocaleTimeString()}</span>
      {(topic || view.feature) && <button className={control+' max-w-full truncate'} onClick={()=>setAllTasks(false)}>← {topic?.name ?? view.feature?.name}</button>}
    </div>
    {view.owners.filter(o => o.issue).map(o => <p key={o.id} role="alert" className={warning}>{o.id} unavailable. {o.issue} Totals exclude this owner.</p>)}
    {notices.map(o => <p key={o.id} className={warning}><strong>{o.id} · </strong>{o.notice}</p>)}
    <div className="flex flex-wrap items-center gap-2">
      <input type="search" aria-label="Search workspace" placeholder="Search tasks, files, features or answers…" value={query}
        className={control + ' min-w-44 flex-1'} onChange={e => setQuery(e.target.value)} />
      <select aria-label="Task scope" className={control} value={scope} onChange={e => setScope(e.target.value)}>
        <option value="">All locations</option><option value="file">File TODOs</option><option value="project">Project TODOs</option><option value="decision">Decisions</option>
      </select>
      <select aria-label="Task status" className={control} value={status} onChange={e => setStatus(e.target.value)}>
        <option value="active">Open + in progress</option><option value="">All statuses</option>
        {TODO_STATUSES.map(s => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
      </select>
      <div className="flex gap-1" role="group" aria-label="Priority">
        {priorities.map(p => <button type="button" key={p} aria-pressed={priority === String(p)}
          className={control + ' font-semibold aria-pressed:border-accent aria-pressed:bg-surface-hover'}
          style={{color: PRIORITY_COLORS[p]}} onClick={() => setPriority(priority === String(p) ? '' : String(p))}>P{p}</button>)}
      </div>
      <button className="text-xs text-accent" onClick={clear}>Reset</button>
    </div>
    {guide && <RelatedReview guide={guide} links={pathLinks} open={openReview}/>}
    <div className="grid min-h-[18rem] flex-1 gap-px rounded border border-border bg-border lg:grid-cols-[minmax(200px,23%)_1fr_minmax(285px,33%)] max-lg:grid-cols-[minmax(0,1fr)] max-lg:grid-rows-[160px_300px_minmax(320px,auto)]">
      <nav aria-label="Workspace owners" className="overflow-y-auto bg-surface py-2 text-xs">
        <button onClick={() => pick('')} className={'flex w-full justify-between px-3 py-2 font-semibold ' + (!owner ? active : '')}>All repositories <span>{filtered.length}</span></button>
        {owners.map(o => <button key={o.id} onClick={() => pick(o.id)}
          className={'flex w-full justify-between px-3 py-1.5 text-left hover:bg-surface-hover ' + (o.id === owner && !project ? active : '')}>
          <span>{o.id}</span><span className="text-text-secondary">{filtered.filter(r => r.owner === o).length}</span></button>)}
        <h3 className={label + ' mt-2 border-t border-border px-3 py-2'}>Projects + linked files</h3>
        {projects.map(({o,p}) => {
          const matches = filtered.filter(r => r.owner === o && inProject(r, p.id));
          return <button key={JSON.stringify([o.id,p.id])} onClick={() => pick(o.id,p.id)}
            className={'block w-full px-3 py-2 text-left hover:bg-surface-hover ' + (owner === o.id && project === p.id ? active : '')}>
            <span className="flex justify-between gap-2 text-[11px] text-text-secondary"><span>{o.id} / {p.id} · {p.status}</span>{matches.length}</span>
            <span className="my-1 line-clamp-2">{p.name}</span>
            <span className="flex h-1 overflow-hidden rounded bg-border" title="Matching tasks by priority">
              {priorities.map(n => <span key={n} style={{ background: PRIORITY_COLORS[n], width: 100 * matches.filter(r => r.task.priority === n).length / Math.max(1,matches.length) + '%' }} />)}
            </span>
          </button>;
        })}
      </nav>
      <div className="min-w-0 overflow-y-auto bg-canvas" key={JSON.stringify([owner,project,query,scope,status,priority])}>
        <div className={label + ' sticky top-0 border-b border-border bg-canvas px-3 py-2'}>{scoped.length} matching {scoped.length === 1 ? 'task' : 'tasks'} · highest priority first</div>
        {scoped.map(({key, owner: o, task: t, project: p}) => <button key={key} aria-current={chosen?.key === key} onClick={() => setSelection(key)}
          className={'block w-full border-b border-border px-3 py-3 text-left hover:bg-surface-hover ' + (chosen?.key === key ? active : '')}>
          <span className="flex flex-wrap items-center gap-x-2 text-xs text-text-secondary">
            <strong style={{color: PRIORITY_COLORS[t.priority]}}>P{t.priority}</strong>
            <span className="font-mono">{o.id} / {t.id}</span>
            <span className="ml-auto">{t.status.replace('_',' ')}</span>
          </span>
          <span className="my-1 line-clamp-2 text-sm [overflow-wrap:anywhere]">{t.text}</span>
          <span className="block truncate text-xs text-text-muted">{p ? p.id + ' · ' + p.name : 'File · ' + t.scope}</span>
          {p?.status === 'paused' && <span className="text-xs font-semibold text-[var(--color-status-warning-text)]">Parent paused</span>}
        </button>)}
        {!chosen && <p className="p-4 text-sm">{pathLinks.length ? 'No matching tasks. See the related review above.' : 'No matching tasks. Change a filter or choose another repository.'}</p>}
      </div>
      {chosen ? <TaskDetail key={chosen.key} row={chosen} rows={rows} guide={guide} open={openReview}/> : <div className="bg-surface p-4 text-sm text-text-secondary">{selectedOwner?.checkout}
        {project && <p>{selectedOwner?.projects.find(p => p.id === project)?.description}</p>}</div>}
    </div>
  </section>;
  const showTasks = allTasks || (!view.feature && !topic);
  const choose = (next?:Topic) => {
    if (standalone) {
      const params = new URLSearchParams();
      if (next) params.set('topic',next.name);
      if (next?.owner && next.featureId) {
        params.set('owner',next.owner);
        params.set('feature',next.featureId);
      }
      history.replaceState(null,'',next ? '#workspace?'+params : '#workspace');
    }
    setTopic(next);
    setImpactOnly(false);
    setMapsOnly(false);
    setPanel(undefined);
    setAllTasks(false);
  };
  return <div className={standalone?'fr-root':'fr-root fr-embedded'} data-theme={dark?'dark':'light'}>
    <header className="fr-top"><div className="fr-wrap">
      <div className="fr-brand">{standalone && <><CanopyLogo size={29}/><b>CanopyTag</b><span /></>}<strong>{view.name}</strong></div>
      <nav aria-label="Workspace view">
        <button aria-pressed={!showTasks} aria-haspopup="dialog" onClick={()=>setPanel('features')}><Icon name="layers"/>Features <span aria-hidden="true">⌄</span></button>
        <button aria-pressed={showTasks} onClick={()=>setAllTasks(true)}><Icon name="list"/>All tasks</button>
      </nav>
      <div className="fr-tools">
        <button onClick={()=>setRefresh(n=>n+1)} title={'Refresh · last read '+new Date(view.readAt).toLocaleTimeString()} aria-label="Refresh workspace"><Icon name="refresh"/></button>
        <button onClick={()=>setDark(v=>!v)} aria-label={dark?'Light theme':'Dark theme'} title={dark?'Light theme':'Dark theme'}><Icon name={dark?'sun':'moon'} size={18}/></button>
        {standalone && <button className="fr-repo" aria-label="Repository tools" aria-haspopup="dialog" title="Repository tools" onClick={()=>setPanel('tools')}><Icon name="folder"/><span>Repository tools</span></button>}
      </div>
    </div></header>
    {showTasks ? <div className="fr-all">{tasks}</div>
      : topic ? <TopicReview key={JSON.stringify(topic)} topic={topic} choose={choose} view={view} rows={rows}
          mapsOnly={mapsOnly} setMapsOnly={setMapsOnly} openStep={i=>{setStep(i);choose();setImpactOnly(true);}}/>
      : view.feature && <FeatureReview view={view} feature={view.feature} rows={rows} step={step} impactOnly={impactOnly}
          onStep={i=>{setStep(i);setImpactOnly(false);}}/>}
    {panel==='features' && <FeaturePicker view={view} choose={choose} close={()=>setPanel(undefined)}/>}
    {panel==='tools' && <Dialog title="Repository tools" close={()=>setPanel(undefined)}>
      <p>Choose a checkout in a new tab. This workspace stays read only.</p>
      {modes.map(({value,label})=><a className="fr-row" key={value} href={'?repository='+value} target="_blank" rel="noopener">
        <span className="fr-name"><b>{label}</b><small>{toolDescriptions[value]}</small></span><Icon name="expand"/>
      </a>)}
    </Dialog>}
  </div>;
}

const toolDescriptions = {
  explorer: 'Files, responsibilities, annotations and assessments',
  table: 'Files, TODOs, projects and agent activity',
  projects: 'Project tasks, decisions and workspace filters',
  graph: 'File relationships and task dependencies',
  analytics: 'Agent activity and usage',
};
