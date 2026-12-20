import { useEffect, useRef, useState, type ReactNode } from 'react';
import { reviewTaskRow, type Experience, type FeatureReviewData, type ReviewFile } from '../../shared/feature-review';
import type { WorkspaceData, WorkspaceRow } from '../../shared/workspace';
import { FeatureLandscape } from './FeatureLandscape';
import '../styles/feature-review.css';

const shapes = {
  branch:'M6 8a3 3 0 1 0 0-6 3 3 0 1 0 0 6M6 8v8M6 22a3 3 0 1 0 0-6 3 3 0 1 0 0 6M18 12a3 3 0 1 0 0-6 3 3 0 1 0 0 6M18 12c0 7-8 7-9 7',
  folder:'M2 6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z M2 10h20',
  list:'m3 6 1.5 1.5L7 4M10 6h11M3 12l1.5 1.5L7 10M10 12h11M3 18l1.5 1.5L7 16M10 18h11',
  arrow:'M4 12h16m-6-6 6 6-6 6', next:'m9 6 6 6-6 6', close:'M6 6l12 12M6 18 18 6',
  pause:'M9 8v8m6-8v8M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0',
  clock:'M12 6v6l4 2M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0',
  moon:'M20 15A9 9 0 0 1 9 3a9.2 9.2 0 1 0 11 12Z',
  sun:'M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0M12 1v2M12 21v2M1 12h2M21 12h2M4 4l2 2M18 18l2 2M4 20l2-2M18 6l2-2',
  refresh:'M21 10a9 9 0 0 0-15-5L3 8m0-5v5h5M3 14a9 9 0 0 0 15 5l3-3m0 5v-5h-5',
  check:'m5 12 4 4L19 6', code:'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  book:'M4 19V5a2 2 0 0 1 2-2h14v14H6a2 2 0 0 0 0 4h14v-4M8 3v14',
  layers:'m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  copy:'M9 9h12v12H9zM15 6V3H3v12h3',
  expand:'M5 19 19 5M6 5h13v13',
};
export function Icon({name, size=17}:{name:keyof typeof shapes; size?: number}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={shapes[name]} /></svg>;
}

export function Dialog({title, close, children, wide=false}: {title:string; close:()=>void; children:ReactNode; wide?:boolean}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return <dialog className={'fr-dialog' + (wide ? ' fr-wide' : '')} aria-label={title} ref={ref}
    onCancel={close} onClick={event => {if (event.target === ref.current) close();}}>
    <div>
      <div className="fr-dialog-head"><h2>{title}</h2><button aria-label="Close" onClick={close}><Icon name="close" size={21}/></button></div>
      {children}
    </div>
  </dialog>;
}

export function FileAddress({path, label='Copy path'}: {path:string;label?:string}) {
  const [message,setMessage] = useState(label);
  return <div className="fr-address"><code>{path}</code><button onClick={async () => {
    try { await navigator.clipboard.writeText(path); setMessage('Copied'); }
    catch { setMessage('Select path to copy'); }
  }}><Icon name="copy" size={15}/><span aria-live="polite">{message}</span></button></div>;
}

function Preview({feature}: {feature:FeatureReviewData}) {
  const [zoom, setZoom] = useState(false);
  const [index,setIndex] = useState(0);
  const [src,setSrc] = useState('');
  useEffect(() => {
    const signal = new AbortController();
    let url = '';
    setSrc('');
    fetch('/api/workspace/preview/' + index, {signal:signal.signal,headers:{'x-canopy-workspace':'read'}})
      .then(res => { if(!res.ok) throw new Error(); return res.blob(); })
      .then(blob => { if (!signal.signal.aborted) {url=URL.createObjectURL(blob); setSrc(url);} })
      .catch(() => {if(!signal.signal.aborted) setSrc('error');});
    return () => {signal.abort(); if(url) URL.revokeObjectURL(url);};
  }, [index]);
  return <div className="fr-shots">
    <div>{feature.previews.map((p,i) => <button key={p.name} aria-pressed={i===index}
      onClick={() => {if(index!==i){ setZoom(false); setSrc(''); setIndex(i); }}}>{p.name}</button>)}</div>
    {src === 'error' || !feature.previews[index].available ? <p role="alert">This study has changed or is unavailable. Check the original.</p> :
      src ? <div className="fr-photo">
        <button aria-label={zoom?'Fit study':'Enlarge study'} aria-pressed={zoom} onClick={()=>setZoom(!zoom)}>
          <img alt={feature.previews[index].name+' · review preview'} src={src}/>
        </button>
      </div> : <p>Opening study…</p>}
  </div>;
}

export function TaskReview({row, close, match}:{row:WorkspaceRow; close:()=>void; match?:string}) {
    const {owner, task, project} = row;
    return <Dialog title={task.id} close={close}>
      <p className="fr-meta">{owner.id} / {task.kind} / {task.scope} · P{task.priority} · {task.status.replace('_',' ')}{match && ' · '+match}</p>
      <h3>{project?.name}</h3>
      {project?.status==='paused' && <p className="fr-caution">Parent project paused</p>}
      <p>{task.text}</p>
      {!!task.tags.length && <p className="fr-meta">{task.tags.map(t => '#'+t).join(' · ')}</p>}
      {!!task.questions.length && <h3>Open questions</h3>}
      {task.questions.map(q=><p key={q}>{q}</p>)}
      {task.decisions.map((d,i)=><blockquote key={i}>{d.question} · {d.choice}<p>{d.words}</p><small>{d.answeredBy} · {d.answeredAt}</small></blockquote>)}
      {task.evidence.map((e,i)=><div key={i}>
        <h3>{[e.kind, e.outcome, ...e.pulls].filter(Boolean).join(' · ')}</h3>
        <p>{e.summary}</p>{e.risk && <p>Residual risk · {e.risk}</p>}
      </div>)}
      {task.dependencies.map((d,i)=><p key={i}>{d.type.replaceAll('_',' ')} · {d.taskId} {d.reason}</p>)}
      {task.paths.map(path=><FileAddress key={path} path={path}/>)}
      <p className="fr-meta">{task.receiptCount} receipts · {owner.checkout} · map {owner.revision}</p>
      <FileAddress label="Copy reference" path={[owner.id,task.scope,task.id].join(':')}/>
    </Dialog>;
}

type Detail = {kind:'study'|'decision'|'hold'} | {kind:'file';file:ReviewFile} |
  {kind:'task';row:WorkspaceRow} | {kind:'link';link:Experience['links'][number]};
function ReviewSources({feature}: {feature: FeatureReviewData}) {
  return <>
    {feature.updates?.map(reference => <FileAddress key={reference} path={reference}/>)}
    <FileAddress path={feature.reference}/>
  </>;
}

function DetailPanel({detail, feature, step, close, notice}:{
  detail:Detail; feature:FeatureReviewData; step:Experience; close:()=>void; notice?:string;
}) {
  if(detail.kind==='task') return <TaskReview row={detail.row} close={close}/>;
  if (detail.kind==='file') {
    const f=detail.file;
    return <Dialog title={f.title} close={close}>
      <p>{f.detail}</p><FileAddress path={f.path}/>
      <p className="fr-meta">{f.line ? 'Reference found on line '+f.line : 'Reference missing. Recheck this file.'}</p>
    </Dialog>;
  }
  if(detail.kind==='link') {
    const {from,to,line}=detail.link;
    const a=feature.files[from], b=feature.files[to];
    return <Dialog title={a.title+' → '+b.title} close={close}>
      <p>{a.detail}</p>
      <FileAddress path={a.path}/>
      <p className="fr-meta">{line ? 'Module reference on line '+line : 'Reference changed. Check the source before relying on this link.'}</p>
      <FileAddress path={b.path}/><p>{b.detail}</p>{step.current && step.impact && <p>{step.impact}</p>}
    </Dialog>;
  }
  if(detail.kind==='hold') return <Dialog title="Work status" close={close}>
    <p>{feature.hold}</p>{notice && <p>{notice}</p>}<p>Review is read only. Verify current ownership and claims before editing.</p>
    <ReviewSources feature={feature}/>
  </Dialog>;
  const withPreview = step.current && !!step.showPreviews && detail.kind === 'study' && feature.previews.length>0;
  return <Dialog title={detail.kind==='study' ? step.action : step.section} close={close} wide={withPreview}>
    <div className={withPreview?'fr-compare':''}>
      {withPreview && <Preview feature={feature}/>}
      <div>
        <h3>{step.prompt}</h3>
        {step.current && <><p>{step.note}</p>{step.limit && <p><strong>Scope</strong> · {step.limit}</p>}</>}
        {step.current ? <><p className="fr-meta">{step.section} · {step.by}</p>
          {step.evidence.map(q=><blockquote key={q}>{q}</blockquote>)}</> :
          <p role="alert" className="fr-caution">Check the original decision. The reference or its wording could not be verified.</p>}
        <ReviewSources feature={feature}/>
      </div>
    </div>
  </Dialog>;
}

interface Props {
  feature:FeatureReviewData; view:WorkspaceData; rows:WorkspaceRow[];
  step:number; onStep:(index:number)=>void; impactOnly?:boolean;
}
function ReviewChart({chart}: {chart: NonNullable<Experience['chart']>}) {
  const maximum = chart.bars.reduce((largest, bar) => Math.max(largest, bar.value), 0);
  return <div className="fr-chart" role="group" aria-label={chart.label}>
    {chart.bars.map((bar, i) => <div key={i}>
      <span aria-hidden="true" style={{
        height: maximum ? 68 * (bar.value / maximum) : 0,
        '--bar': bar.color ?? 'var(--green)',
      } as React.CSSProperties}/>
      <b>{bar.label}</b>{bar.detail && <small>{bar.detail}</small>}
    </div>)}
  </div>;
}

export function FeatureReview({feature, view, rows, step: index, onStep, impactOnly}:Props) {
  const [detail, setDetail]=useState<Detail>();
  const current = feature.steps[index] ? index : 0;
  const step = feature.steps[current];
  const owner = view.owners.find(o => o.id === feature.owner);
  const tasks = step.tasks.map(ref => ({...ref, row:reviewTaskRow(feature, ref, rows)}));
  const unavailable = view.owners.filter(o => o.issue);
  const common = step.links.length > 1 && step.links.every(l=>l.to===step.links[0].to);
  const route = (file:ReviewFile) => file.path.split('/').pop();
  const [moreLinks, setMoreLinks]=useState(false);
  const [moreTasks, setMoreTasks]=useState(false);
  return <>
      <div className="fr-scroll">
        <div className="fr-hero">
          <FeatureLandscape/>
          <div className="fr-wrap">
            <p className="fr-breadcrumb">{feature.group} <Icon name="next" size={13}/> Feature review</p>
            <h1>{feature.name}</h1>
            <p className="fr-deck">{feature.summary}</p>
            {feature.hold && <button className="fr-hold" onClick={()=>setDetail({kind:'hold'})}><Icon name="pause" size={15}/>{feature.hold}</button>}
          </div>
        </div>
        <nav className="fr-nav" aria-label="User experiences"><div className="fr-wrap">
          {feature.steps.map((s,i)=><button key={s.name} aria-pressed={current===i}
            onClick={()=>{onStep(i);setMoreTasks(false);setMoreLinks(false);}}>{s.name}</button>)}
        </div></nav>
        <div className="fr-wrap">
          {!!unavailable.length && <p role="alert" className="fr-caution">Unavailable repositories · {unavailable.map(o=>o.id).join(', ')}</p>}
          <div className="fr-grid">
            <div className="fr-left">
              <section className="fr-panel fr-choice">
                <div className="fr-cap">
                  <span className={step.current?'fr-state':'fr-caution'}><Icon name={step.current?'book':'refresh'} size={15}/>{step.current?step.status:'Check source'}</span>
                  <button onClick={()=>setDetail({kind:'decision'})}>{step.by} <Icon name="expand" size={13}/></button>
                </div>
                {impactOnly && <p className="fr-caution">Impact only · This review concerns {feature.name}. A shared file does not extend the decision to another feature.</p>}
                <h2>{step.title}</h2>
                {step.current ? <>
                  <p>{step.summary}</p>
                  {step.limit && <p className="fr-meta"><strong>Scope</strong> · {step.limit}</p>}
                  {step.chart && <ReviewChart chart={step.chart}/>}
                </> : <p role="alert">{
                  feature.referenceState === 'changed' ? 'The source changed after review.' :
                  feature.referenceState === 'unavailable' ? 'The source is unavailable.' :
                  feature.referenceState === 'unverified' ? 'No source revision was recorded.' :
                  'The cited section or wording could not be verified.'
                } Recheck the decision and its scope.</p>}
                <div className="fr-action"><button onClick={()=>setDetail({kind:'study'})}>
                  <Icon name="book"/>{step.current ? step.action : 'Check source'}<Icon name="arrow"/>
                </button>
                  {step.current && step.chart?.caption && <small>{step.chart.caption}</small>}
                </div>
              </section>
              {tasks.length > 0 && <section className="fr-panel fr-tasks">
                <h2>Related tasks <span>{tasks.length}</span></h2>
                {tasks.slice(0,moreTasks?undefined:3).map(({scope,id,title,row})=>{
                  const done=row?.task.status==='done';
                  return <button key={JSON.stringify([scope,id])} className="fr-row" disabled={!row} onClick={()=>row&&setDetail({kind:'task',row})}>
                    <span className={'fr-tick'+(done?' fr-done':'')}>{done && <Icon name="check" size={14}/>}</span>
                    <span className="fr-name"><b>{title}</b><small>{row?.task.id ?? id} {row && ' · P'+row.task.priority}</small></span>
                    <span className="fr-status">{row ? row.task.status.replace('_',' ') : 'Missing'}
                      {row?.project?.status==='paused' && <small>Project paused</small>}</span><Icon name="next" size={15}/>
                  </button>;
                })}
                {tasks.length>3 && <button className="fr-more" onClick={()=>setMoreTasks(v=>!v)}>{moreTasks?'Show fewer tasks':'Show all '+tasks.length+' tasks'}</button>}
              </section>}
            </div>
            {(step.files.length > 0 || step.links.length > 0 || (step.current && step.impact)) && <aside className="fr-side">
              {step.files.length > 0 && <section className="fr-panel fr-files">
                <h2>Files <span>{step.files.length}</span></h2>
                {step.files.map(key=>{
                  const file=feature.files[key];
                  return <button className="fr-row" key={key} onClick={()=>setDetail({kind:'file',file})}>
                    <span className="fr-file"><Icon name="code" size={17}/></span>
                    <span className="fr-name"><b>{route(file)}</b><small>{file.line?file.title:'Check file reference'}</small></span>
                    <Icon name="next" size={15}/>
                  </button>;
                })}
              </section>}
              {(step.links.length > 0 || (step.current && step.impact)) && <section className="fr-panel fr-links">
                <h2>{step.links.length ? <>Dependencies <span>{step.links.length}</span></> : 'Impact'}</h2>
                {step.current && step.impact && <p>{step.impact}</p>}
                {common && <button className="fr-origin" onClick={()=>setDetail({kind:'file',file:feature.files[step.links[0].to]})}><Icon name="branch"/>{step.linkTitle ?? feature.files[step.links[0].to].title}</button>}
                <div className={common?'fr-tree':''}>{step.links.slice(0,moreLinks?undefined:3).map(link=>
                  <button key={link.from+link.to} onClick={()=>setDetail({kind:'link',link})}>
                    {common?feature.files[link.from].title:feature.files[link.to].title}
                    {!link.line && <small>Check reference</small>}<Icon name="next" size={14}/>
                  </button>)}</div>
                {step.links.length>3 && <button className="fr-more" onClick={()=>setMoreLinks(v=>!v)}>{moreLinks?'Show fewer':'Show '+(step.links.length-3)+' more'}</button>}
              </section>}
            </aside>}
          </div>
          <footer className="fr-foot"><span>{owner?.checkout} · Read only</span><span>Map {owner?.revision??'unavailable'} · {new Date(view.readAt).toLocaleTimeString()}</span></footer>
        </div>
      </div>
    {detail && <DetailPanel detail={detail} feature={feature} step={step} notice={owner?.notice} close={()=>setDetail(undefined)}/>}
  </>;
}
