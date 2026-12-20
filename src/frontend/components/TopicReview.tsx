import { useState } from 'react';
import { relatedSteps, topicReview, reference, type Topic, type Review } from '../../shared/topics';
import type { FeatureReviewData } from '../../shared/feature-review';
import type { WorkspaceData, WorkspaceRow } from '../../shared/workspace';
import { Dialog, FileAddress, Icon, TaskReview } from './FeatureReview';
import { FeatureLandscape } from './FeatureLandscape';

export function FeaturePicker({ view, choose, close }: {
  view: WorkspaceData; choose: (topic?: Topic) => void; close: () => void;
}) {
  const [input,setInput] = useState('');
  const term = input.trim();
  const matches = (...text: string[]) => text.join(' ').toLowerCase().includes(term.toLowerCase());
  const features = view.owners.flatMap(o => o.features.map(f => ({o, f})))
    .filter(({o,f}) => matches(o.id, f.id, f.name, ...f.tags));
  const areas = view.outline?.areas.filter(area => matches(area.name)) ?? [];
  const tags = [...new Set(view.owners.flatMap(o => [
    ...o.tasks.flatMap(t => t.tags), ...o.files.flatMap(f => f.tags), ...o.features.flatMap(f => f.tags),
  ]))].sort().filter(tag => matches(tag));
  return <Dialog title="Find a feature" close={close}>
    <form onSubmit={event => { event.preventDefault(); if(term) choose({name:term}); }}>
      <input className="fr-find" type="search" autoFocus aria-label="Find a feature or topic"
        placeholder="Search features, tags or a phrase…" value={input} onChange={e=>setInput(e.target.value)}/>
      {!!term && <button className="fr-row"><Icon name="layers"/><span className="fr-name"><b>Explore “{term}”</b>
        <small>Search all owner maps</small></span><Icon name="arrow"/></button>}
    </form>
    <div className="fr-results">
      {view.feature && matches(view.feature.name) && <button className="fr-row" onClick={()=>choose()}>
        <Icon name="book"/><span className="fr-name"><b>{view.feature.name}</b><small>Guided review · {view.feature.owner}</small></span><Icon name="next"/></button>}
      {!!areas.length && <details open><summary>Owner review · {areas.length}</summary>
        {areas.map(a=><button className="fr-row" key={a.name} onClick={()=>choose({name:a.name})}>
          <span className="fr-name"><b>{a.name}</b>{a.name===view.feature?.name && <small>From owner maps</small>}</span><Icon name="next" size={14}/></button>)}</details>}
      {!!features.length && <details open><summary>CanopyTag features · {features.length}</summary>
        {features.map(({o,f})=><button className="fr-row" key={JSON.stringify([o.id,f.id])}
          onClick={()=>choose({owner:o.id,featureId:f.id,name:f.name})}>
          <span className="fr-name"><b>{f.name}</b><small>{o.id} · {f.id}{f.status && ' · '+f.status}</small></span><Icon name="next"/></button>)}</details>}
      {!!tags.length && <details><summary>Tags · {tags.length}</summary>
        {tags.map(tag=><button key={tag} className="fr-tag" onClick={()=>choose({name:tag})}>#{tag}</button>)}</details>}
    </div>
  </Dialog>;
}

type Detail = 'source' | 'coverage' | 'notice' | Review['tasks'][number] | Review['files'][number] | Review['features'][number];
const count = (n: number, noun: string) => n+' '+noun+(n===1?'':'s');
const firstSentence = (text: string) => text.split(/(?<=[.!?])\s+/)[0];

function Connections({ guide, steps, open }: {
  guide:FeatureReviewData; steps:ReturnType<typeof relatedSteps>; open:(index:number)=>void;
}) {
  return <section className="fr-panel fr-links">
    <h2>Also in {guide.name}</h2>
    <p>Code references from the guided review</p>
    {steps.map(({step,index,links})=><details className="fr-connections" key={index} open={index===steps[0].index}>
      <summary>{step.name} · {links.length}</summary>
      {links.map(({from,to,line})=><details key={JSON.stringify([from,to])}>
        <summary>{guide.files[from].title} → {guide.files[to].title}{!line && ' · Recheck'}</summary>
        <FileAddress path={guide.files[from].path}/>
        <p>{line?'Module reference on line '+line:'Reference missing. Check the source.'}</p>
        <FileAddress path={guide.files[to].path}/>
      </details>)}
      <button className="fr-more" onClick={()=>open(index)}>Open {step.name} ↗</button>
    </details>)}
  </section>;
}

export function TopicReview({ view, rows, topic, choose, mapsOnly, setMapsOnly, openStep }: {
  view: WorkspaceData; rows: WorkspaceRow[]; topic: Topic; choose: (topic:Topic) => void;
  mapsOnly: boolean; setMapsOnly: (value:boolean) => void;
  openStep: (index:number)=>void;
}) {
  const [detail,setDetail] = useState<Detail>();
  const [showAll,setShowAll] = useState(false);
  const [showFiles,setShowFiles] = useState(false);
  const [showFeatures,setShowFeatures] = useState(false);
  const review = topicReview(view, rows, topic, mapsOnly);
  const { tasks, active, files, features, questions, decisions, dependencies, area, receipts, direct, mentions, routedTasks } = review;
  const owners = view.owners.filter(o=>!topic.owner || topic.owner===o.id);
  const notices = owners.filter(o=>o.notice);
  const primary = features.find(f=>f.match==='Feature');
  const hasArea = !!view.outline?.areas.some(a=>a.name.toLowerCase()===topic.name.toLowerCase()) && !topic.featureId;
  const steps = view.feature ? relatedSteps(view.feature,topic) : [];
  const warning = notices.length===1 ? firstSentence(notices[0].notice!) : 'Owner notices';
  const close = () => setDetail(undefined);
  const fallbackTask = active[0] ?? tasks[0];
  const latestChange = !active.length && fallbackTask?.row.task.status==='done' && fallbackTask.row.task.evidence[0]?.summary;
  const next = questions[0]?.text ?? (fallbackTask ? firstSentence(latestChange || fallbackTask.row.task.text) : primary?.feature.description);
  const action = area && firstSentence(area.check);
  const actionTitle = action && action.length <= 110 ? action : undefined;
  const hasRecords = tasks.length+files.length+features.length>0;
  const taskCounts = [direct+' tagged or linked', mentions+(mentions===1?' text match':' text matches'),
    ...(routedTasks ? [routedTasks+' via owner review'] : [])].join(' · ');
  const more = (n:number, show:boolean, change:(show:boolean)=>void) => n>5 &&
    <button className="fr-more" onClick={()=>change(!show)}>{show?'Show fewer':'Show all '+n}</button>;
  return <div className="fr-scroll fr-topic">
    <div className="fr-hero">
      <FeatureLandscape/>
      <div className="fr-wrap">
        <p className="fr-breadcrumb">{topic.owner ?? view.name} <Icon name="next" size={13}/>{topic.featureId?'Feature':'Topic'} review</p>
        <h1>{topic.name}</h1>
        <p className="fr-deck">{count(tasks.length,'task')} · {count(receipts,'receipt')} · {count(files.length,'file path')}</p>
        {!!notices.length && <button className="fr-hold" onClick={()=>setDetail('notice')}><Icon name="pause" size={15}/>{warning}</button>}
      </div>
    </div>
    <div className="fr-wrap">
      {view.outlineIssue && <p className="fr-caution" role="alert">{view.outlineIssue}</p>}
      {owners.filter(o=>o.issue).map(o=><p className="fr-caution" role="alert" key={o.id}>{o.id} unavailable. Totals exclude this owner.</p>)}
      {topic.featureId && !primary && <p role="alert" className="fr-caution">Feature card unavailable. Check the owner map.</p>}
      <div className="fr-grid">
        <div className="fr-left">
          <section className="fr-panel fr-choice">
            <div className="fr-cap">
              <span className="fr-state"><Icon name={area?'book':'layers'} size={15}/>{area?'Owner review':'CanopyTag'}</span>
              {(hasArea || steps.length>0) && <label className="fr-switch"><input type="checkbox" checked={mapsOnly}
                onChange={e=>setMapsOnly(e.target.checked)}/>CanopyTag only</label>}
            </div>
            {area ? <>
              <h2>{actionTitle ?? 'What needs a closer look?'}</h2>
              <p>{actionTitle ? area.check.slice(actionTitle.length).trim() || area.evidence : area.check}</p>
              <div className="fr-action"><button onClick={()=>setDetail('source')}>Review evidence <Icon name="arrow"/></button>
                <small>{view.outline?.owner} · Work by feature</small></div>
            </> : <>
              <h2>{questions.length && primary?.feature.description ? firstSentence(primary.feature.description) :
                questions.length?'What’s still open?':active.length?'What’s in progress or open?':tasks.length?'What does the history show?':hasRecords?'What’s documented?':'No matching records'}</h2>
              <p>{next ?? (hasRecords ? 'Check the linked records for scope and evidence.' : 'Try another feature, tag or phrase.')}</p>
              {primary && !!questions.length && <div className="fr-action"><button onClick={()=>setDetail(primary)}>Open feature card <Icon name="arrow"/></button>
                <small>{count(questions.length,'open question')}</small></div>}
              {!!tasks.length && !active.length && !questions.length && <p className="fr-meta">No open or in-progress tasks or open questions found in these records.</p>}
              {fallbackTask && !questions.length && <div className="fr-action"><button onClick={()=>setDetail(fallbackTask)}>Read task <Icon name="arrow"/></button>
                <small>{fallbackTask.row.task.id}</small></div>}
            </>}
          </section>
          {(!!questions.length || !!decisions.length) && <section className="fr-panel">
            <h2>Questions &amp; decisions</h2>
            {questions.map((q,i)=>q.row ? <button key={i} className="fr-row" onClick={()=>setDetail({row:q.row!,match:'Open question'})}>
              <span className="fr-name"><b>{q.text}</b><small>{q.source}</small></span><Icon name="next"/></button>
              : !q.hints.length ? <p className="fr-question" key={i}>{q.text}<small>{q.source}</small></p>
              : <details key={i} className="fr-check">
                <summary>{q.text}<small>{q.source} · {count(q.hints.length,'suggested file')}</small></summary>
                {q.hints.map(({file,tags})=><button key={file.path} className="fr-row" onClick={()=>setDetail(file)}>
                  <Icon name="code"/><span className="fr-name"><b>{file.card?.title ?? file.path}</b>
                  <small>Matching tags · {tags.join(' · ')}</small></span><Icon name="next"/></button>)}
              </details>)}
            {decisions.map(({row,answer},i)=><button key={i} className="fr-row" onClick={()=>setDetail({row,match:'Decision'})}>
              <span className="fr-name"><b>{answer.question}</b>{answer.choice}<small>{reference(row)}</small></span><Icon name="next"/></button>)}
          </section>}
          {!!tasks.length && <section className="fr-panel">
            <h2>Related tasks <span>{tasks.length}{tasks.every(t=>t.row.task.status==='done')?' completed':''}</span></h2>
            {tasks.slice(0,showAll?undefined:5).map(item=>{
              const {row:{key,owner,task,project},match}=item;
              const done=task.status==='done';
              return <button key={key} className="fr-row" onClick={()=>setDetail(item)}>
                <span className={'fr-tick'+(done?' fr-done':'')}>{done && <Icon name="check" size={14}/>}</span>
                <span className="fr-name"><b>{firstSentence(task.text)}</b>
                  <small>{[owner.id,task.id,'P'+task.priority,match,...task.evidence.flatMap(e=>e.pulls)].join(' · ')}</small></span>
                <span className="fr-status">{task.status.replace('_',' ')}{project?.status==='paused' && <small>Parent paused</small>}</span>
                <Icon name="next" size={15}/>
              </button>;
            })}
            {more(tasks.length,showAll,setShowAll)}
          </section>}
        </div>
        <aside className="fr-side">
          <section className="fr-panel fr-links">
            <h2>How it was found</h2>
            <p>{taskCounts}</p>
            {!!tasks.length && <div className="fr-meter" aria-hidden="true">
              <span style={{width:100*direct/tasks.length+'%'}}/><span style={{width:100*routedTasks/tasks.length+'%'}}/>
            </div>}
            <p>{count(questions.length,'open question')} · {count(decisions.length,'decision')} · {dependencies.length} task links</p>
            <button className="fr-more" onClick={()=>setDetail('coverage')}>What needs a human check? ↗</button>
          </section>
          {!mapsOnly && !!steps.length && view.feature && <Connections guide={view.feature} steps={steps} open={openStep}/>}
          {!!files.length && <section className="fr-panel">
            <h2>Files &amp; paths <span>{files.length}</span></h2>
            {files.slice(0,showFiles?undefined:5).map(item=><button className="fr-row" key={JSON.stringify([item.owner.id,item.path])} onClick={()=>setDetail(item)}>
              <span className="fr-file"><Icon name="folder"/></span>
              <span className="fr-name"><b>{item.card?.title || item.path.split('/').slice(-2).join('/')}</b>
                <small>{item.owner.id} · {item.match}{item.card?.status && ' · '+item.card.status}{!item.card && ' · No annotation'}</small></span>
              <Icon name="next" size={15}/></button>)}
            {more(files.length,showFiles,setShowFiles)}
          </section>}
          {!!dependencies.length && <section className="fr-panel"><h2>Task links</h2>
            {dependencies.map(({row,link},i)=><button key={i} className="fr-row" onClick={()=>setDetail({row,match:'Task link'})}>
              <Icon name="branch"/><span className="fr-name"><b>{row.task.id} {link.type.replaceAll('_',' ')} {link.taskId}</b>
                <small>{row.owner.id} · {row.task.scope}</small></span></button>)}
          </section>}
          {!!features.length && <section className="fr-panel"><h2>Feature cards <span>{features.length}</span></h2>
            {features.slice(0,showFeatures?undefined:5).map(f=><button key={JSON.stringify([f.owner.id,f.feature.id])} className="fr-row" onClick={()=>setDetail(f)}>
              <Icon name="layers"/><span className="fr-name"><b>{f.feature.name}</b>
                <small>{f.owner.id} · {f.match} {f.feature.status && ' · '+f.feature.status}</small></span><Icon name="next" size={15}/></button>)}
            {more(features.length,showFeatures,setShowFeatures)}
          </section>}
        </aside>
      </div>
      <footer className="fr-foot"><span>{owners.filter(o=>!o.issue).length} of {owners.length} repositories · Read only</span>
        <span>Read at {new Date(view.readAt).toLocaleTimeString()}</span></footer>
    </div>
    {detail==='notice' && <Dialog title="Work status" close={close}>
      {notices.map(o=><p key={o.id}>{o.id} · {o.notice}</p>)}
    </Dialog>}
    {detail==='source' && area && view.outline && <Dialog title={topic.name+' · Owner review'} close={close}>
      <h3>Current evidence</h3><p>{area.evidence}</p>
      <h3>Recommended next check</h3><p>{area.check}</p>
      <FileAddress path={view.outline.reference}/><p className="fr-meta">Work by feature · {view.outline.owner} · Review guidance only. Check the full source and holds before acting.</p>
    </Dialog>}
    {detail==='coverage' && <Dialog title="What needs a human check?" close={close}>
      <h3>Confirm relevance</h3><p>{taskCounts}. Links come from feature assignments or exact tags. Text matches include paths, questions and receipts. A mention alone can be incidental.</p>
      <h3>Check the boundaries</h3>
      {!primary && <p>No dedicated feature card matched this name. If this is a lasting capability, identify a canonical file and describe its scope once in the owner map.</p>}
      <p>{files.filter(f=>f.card?.status==='suppressed').length} suppressed records. Verify the original paths and current use. File references do not establish runtime dependencies.</p>
      <h3>Record the missing context once</h3>
      <p>{area && 'The recommended check comes from a separate owner review. '}{!questions.length && 'No open question found. '}{!decisions.length && 'No decision receipt found. '}Keep real questions, links and answers on the owning records. A completed task does not approve a design.</p>
      <details><summary>Owner maps</summary>{owners.map(o=><p key={o.id}>{o.id} · {o.checkout} · {o.revision ?? 'Unavailable'}</p>)}</details>
    </Dialog>}
    {detail && typeof detail==='object' && ('row' in detail ? <TaskReview {...detail} close={close}/> :
      'path' in detail ? <Dialog title={detail.path.split('/').pop()!} close={close}>
        <p className="fr-meta">{detail.owner.id} · {detail.match} · {detail.card?.status ?? (detail.card?'File record':'No annotation')}</p>
        {detail.via && <p className="fr-meta">Linked from {detail.via}</p>}
        <h3>{detail.card?.title}</h3><p>{detail.card?.summary}</p>
        <FileAddress path={detail.path}/>
        {detail.card?.tags.map(tag=><button className="fr-tag" key={tag} onClick={()=>{close();choose({name:tag});}}>#{tag}</button>)}
        {!!detail.card?.related.length && <h3>Recorded relationships</h3>}
        {detail.card?.related.map((link,i)=><p key={i}>{link.relation ?? 'Related'} · {link.path}</p>)}
      </Dialog> : <Dialog title={detail.feature.name} close={close}>
        <p className="fr-meta">{detail.owner.id} · {detail.feature.id} · {detail.match}</p>
        <p>{detail.feature.description}</p>
        {detail.feature.canonicalFile && <FileAddress path={detail.feature.canonicalFile}/>}
        {detail.feature.openQuestions.map(q=><p key={q}>{q}</p>)}
        {!topic.featureId && <div className="fr-action"><button onClick={()=>{close();choose({name:detail.feature.name,featureId:detail.feature.id,owner:detail.owner.id});}}>Open feature <Icon name="arrow"/></button></div>}
      </Dialog>)}
  </div>;
}
