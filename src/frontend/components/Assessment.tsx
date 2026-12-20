import { useEffect, useState } from 'react';
import { differingAnswers, reviewAssessment, reviewGuides, reviewKinds, sections,
  type Assessment, type AssessmentItem, type AssessmentTarget, type ReviewKind } from '../../shared/assessment';
import type { MergedFileRecord, Task } from '../../shared/types';
import { api } from '../lib/api';
import { useWorkspace } from '../stores/workspace';

type Section = keyof typeof sections;
const empty: Record<Section, string> = {
  decisions: 'No answer recorded here. Check the owning task before assuming a choice was made.',
  review: 'No explicit limits or questions found. Check the intended use with the owner.',
  evidence: 'No criteria or results recorded here. Look for a check and its outcome on the owning task.',
  scope: 'No linked scope. Check the source and its intended reader.',
  reuse: 'No observations yet. Use a file comment to preserve a useful idea and where it applies.',
};

const caption = 'text-[11px] font-semibold uppercase tracking-wider text-text-secondary';
const linkStyle = 'text-xs font-semibold text-text-secondary underline decoration-accent underline-offset-4 hover:text-text-primary';

function useReport({ file, project, todo }: AssessmentTarget, version: object, refresh: number) {
  const [result, setResult] = useState<{ report?: Assessment; error?: string }>({});
  useEffect(() => {
    let current = true;
    setResult({});
    if (file || project) {
      void api.fetchAssessment({ file, project, todo }).then(
        report => { if (current) setResult({ report }); },
        error => { if (current) setResult({ error: error.message }); },
      );
    }
    return () => { current = false; };
  }, [file, project, todo, version, refresh]);
  return result;
}

function RecordRow({ item, current }: { item: AssessmentItem; current?: string }) {
  const selectFile = useWorkspace(s => s.selectFile);
  const setView = useWorkspace(s => s.setViewMode);
  const openProject = useWorkspace(s => s.openProject);
  const known = useWorkspace(s => item.file && s.index.some(f => f.path === item.file));
  return <li className="space-y-1 border-t border-border py-3">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <span className={`text-xs font-semibold ${item.attention ? 'text-[var(--color-status-warning-text)]' : 'text-text-secondary'}`}>
        {item.label}
      </span>
      {known && item.file !== current && <button className={linkStyle} type="button" onClick={() => {
        void selectFile(item.file!);
        setView('explorer');
      }}>Open file →</button>}
      {item.project && current && <button type="button" className={linkStyle}
        onClick={() => openProject(item.project!)}>Open project →</button>}
    </div>
    <p className="whitespace-pre-wrap text-sm leading-relaxed text-text-primary">{item.text}</p>
    {item.detail && <p className="whitespace-pre-wrap text-sm leading-relaxed text-text-secondary">{item.detail}</p>}
    <p className="font-mono text-[11px] text-text-muted">{item.source}</p>
  </li>;
}

function Review({ report, kind }: { report: Assessment; kind: ReviewKind }) {
  const { question, action, holds, rows, empty, more, remaining } = reviewAssessment(report, kind);
  return <div className="space-y-2" aria-live="polite">
    <h4 className="font-semibold text-text-primary">{question}</h4>
    <p className="text-sm text-text-secondary">{action}</p>
    {!!holds.length && <div className="rounded border-l-2 border-warning bg-[var(--color-status-warning-bg)] px-3 py-2">
      <div className={caption}>On hold · {holds.length}</div>
      {holds.map((row, i) => <p key={i} className="text-sm">{row.source} · {row.text}</p>)}
    </div>}
    {rows.length ? <ul>{rows.map((item, i) =>
      <RecordRow key={i} item={item} current={report.target.file} />)}</ul>
      : <p className="text-sm text-text-primary">{empty}</p>}
    {!!(more || remaining) && <p className="text-xs text-text-secondary">
      {more > 0 && <span>{more} more relevant {more === 1 ? 'record' : 'records'}. </span>}
      {remaining > 0 && <span>{remaining} other {remaining === 1 ? 'flag' : 'flags'}. </span>}
      Open a section above for details.
    </p>}
  </div>;
}

function isReview(active?: Section | ReviewKind): active is ReviewKind {
  return !!active && active in reviewGuides;
}

function Column({ report, active, comparing }: { report: Assessment; active?: Section | ReviewKind; comparing: boolean }) {
  return <div className="min-w-0 flex-1">
    {comparing && <div className="mb-3">
      <p className="font-mono text-xs font-semibold text-text-primary">{report.subject}</p>
      <p className="mt-1 text-xs capitalize text-text-secondary">{report.context}</p>
      <p className="mt-2 text-sm text-text-primary">{report.summary ?? 'No recorded summary.'}</p>
    </div>}
    {isReview(active) ? <Review report={report} kind={active} />
      : <Overview report={report} active={active} comparing={comparing} />}
  </div>;
}

function Overview({ report, active, comparing }: { report: Assessment; active?: Section; comparing: boolean }) {
  const decisions = report.items.filter(row => row.section === 'decisions');
  const decision = decisions.length === 1 && active !== 'decisions' ? decisions[0] : undefined;
  const result = report.items.find(row => row.section === 'evidence' && row.receipt && row.attention)
    ?? report.items.find(row => row.receipt?.kind === 'validation');
  const rows = report.items.filter(row => row.section === active);
  const hold = report.items.find(row => row.attention === 'hold');
  return <>
    <div className={!comparing ? 'grid gap-4 lg:grid-flow-col lg:auto-cols-fr' : 'space-y-3'}>
      {decision && <div className="border-l-2 border-accent pl-3">
        <div className={caption}>Recorded choice</div>
        <p className="mt-1 text-sm leading-relaxed text-text-primary">{decision.text}</p>
        <p className="mt-1 text-xs text-text-secondary">{decision.receipt?.decision?.answeredBy} · {decision.receipt?.decision?.answeredAt.slice(0, 10)}</p>
      </div>}
      {decisions.length > 1 && active !== 'decisions' && <div className="border-l-2 border-accent pl-3">
        <div className={caption}>Decision history</div>
        <p className="mt-1 text-sm text-text-primary">Compare the scope and dates of {decisions.length} answers in Decisions.</p>
      </div>}
      {result && !active && <div className="border-l-2 border-border pl-3">
        <div className={caption}>{result.receipt?.kind} · {result.receipt?.outcome}</div>
        <p className="mt-1 text-sm leading-relaxed text-text-primary">{result.text}</p>
      </div>}
      <div className={`border-l-2 pl-3 ${hold ? 'border-warning' : 'border-border'}`}>
        <div className={caption}>{hold?.label ?? 'Next check'}</div>
        <p className="mt-1 text-sm leading-relaxed text-text-primary">{report.next}</p>
      </div>
    </div>
    {active && <div className="mt-3">
      {rows.length ? <ul>{rows.map((row, i) =>
        <RecordRow key={i} item={row} current={report.target.file} />)}</ul>
        : <p className="border-t border-border pt-3 text-sm text-text-secondary">{empty[active]}</p>}
      {active === 'evidence' && <p className="mt-2 text-xs text-text-secondary">
        Receipts describe recorded outcomes. Verify the target revision and consumer separately.
      </p>}
    </div>}
  </>;
}

export function AssessmentPanel({ target, version, tasks }: { target: AssessmentTarget; version: object; tasks?: Task[] }) {
  const [refresh, setRefresh] = useState(0);
  const [other, setOther] = useState('');
  const [taskId, setTaskId] = useState('');
  const [active, setActive] = useState<Section | ReviewKind>();
  const first = useReport({ ...target, todo: tasks?.some(t => t.id === taskId) ? taskId : target.todo }, version, refresh);
  const second = useReport({ file: other }, version, refresh);
  const index = useWorkspace(s => s.index);
  const reports = [first.report, second.report].filter((r): r is Assessment => !!r);
  const issues = reports.flatMap(r => r.items).filter(i => i.attention);
  const conflicts = differingAnswers(reports);
  return <section aria-label="Assessment" className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-3 [overflow-wrap:anywhere] sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-base font-semibold text-text-primary">Assessment</h3>
        {!other && <span className="text-xs capitalize text-text-secondary">{first.report?.context}</span>}
      </div>
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
        <select aria-label="Guided review" value={isReview(active) ? active : ''}
          className="min-w-0 max-w-full rounded border border-border bg-canvas px-2 py-1 text-xs text-text-primary"
          onChange={event => setActive(reviewKinds.find(kind => kind === event.target.value))}>
          <option value="">Guided review…</option>
          {reviewKinds.map(kind => <option key={kind} value={kind}>{reviewGuides[kind].title}</option>)}
        </select>
        {!!tasks?.length && <select value={taskId} aria-label="Assessment scope"
          className="min-w-0 max-w-full rounded border border-border bg-canvas px-2 py-1 text-xs text-text-secondary"
          onChange={event => setTaskId(event.target.value)}>
          <option value="">Whole file</option>
          {tasks.map(task => <option key={task.id} value={task.id} title={task.text}>{task.id}</option>)}
        </select>}
        {target.file && index.length > 1 && <select value={other} aria-label="Compare with another file"
          className="min-w-0 max-w-[16rem] rounded border border-border bg-canvas px-2 py-1 text-xs text-text-secondary"
          onChange={event => setOther(event.target.value)}>
          <option value="">Compare with…</option>
          {index.filter(f => f.path !== target.file).map(f => <option key={f.path} value={f.path}>{f.path}</option>)}
        </select>}
        {other && <button type="button" className={linkStyle} onClick={() => setOther('')}>Close comparison</button>}
        <button type="button" className={linkStyle} onClick={() => setRefresh(n => n + 1)}>Refresh</button>
      </div>
    </div>
    {(first.error || second.error) && <p role="alert" className="text-sm text-error">{first.error || second.error}</p>}
    {(!first.report && !first.error || other && !second.report && !second.error) &&
      <p role="status" className="text-sm text-text-muted">Reading the owner records…</p>}
    {reports.length > 0 && <>
      {!!conflicts.length && <button type="button" className="text-left text-sm text-[var(--color-status-warning-text)]"
        onClick={() => setActive('decisions')}>Different answers · {conflicts.map(([question]) => question).join(' · ')} →</button>}
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-y border-border" role="group" aria-label="Assessment sections">
        {(Object.keys(sections) as Section[]).map(key => {
          const count = reports.flatMap(r => r.items).filter(i => i.section === key).length;
          const attention = issues.some(i => i.section === key);
          return <button type="button" key={key} aria-expanded={active === key}
            className={`border-b-2 py-2 text-xs font-semibold transition-colors hover:text-text-primary ${active === key
              ? 'border-accent text-text-primary' : 'border-transparent text-text-secondary'}`}
            onClick={() => setActive(active === key ? undefined : key)}>
            {sections[key]} <span className={`ml-1 inline-block min-w-5 rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${attention
              ? 'bg-[var(--color-status-warning-bg)] text-[var(--color-status-warning-text)]' : 'bg-canvas text-text-secondary'}`}>
              {count}{attention && <span className="sr-only"> with items to check</span>}
            </span>
          </button>;
        })}
      </div>
      <div className={other ? 'grid gap-4 lg:grid-cols-2' : ''}>
        {reports.map(r => <Column key={r.subject} report={r} active={active} comparing={!!other} />)}
      </div>
    </>}
  </section>;
}

export function FileAssessment({ file }: { file: MergedFileRecord }) {
  return <AssessmentPanel target={{ file: file.path }} version={file} tasks={file.todos} />;
}

export function TaskAssessment({ project, task }: { project: string; task: Task }) {
  const [open, setOpen] = useState(false);
  return <div className="mt-2 space-y-2">
    <button type="button" className={linkStyle} aria-expanded={open}
      onClick={() => setOpen(!open)}>{open ? 'Close assessment' : 'Assess task'}</button>
    {open && <AssessmentPanel target={{ project, todo: task.id }} version={task} />}
  </div>;
}
