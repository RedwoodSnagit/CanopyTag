import { expect, it } from 'vitest';
import { relatedSteps, topicReview } from '../src/shared/topics';
import type { FeatureReviewData } from '../src/shared/feature-review';
import { workspaceRows, type WorkspaceData, type WorkspaceOwner, type WorkspaceTask } from '../src/shared/workspace';

const task: WorkspaceTask = {
  kind: 'project', id: 'A', scope: 'P', priority: 2, status: 'done', text: 'Reopen the trail map.',
  createdAt: '2026-01-02', tags: [], questions: [], decisions: [], dependencies: [], owners: [], paths: [],
  receiptCount: 1, evidence: [{ kind:'change', summary:'Fixed reload', pulls:['#1'] }],
};
const owner: WorkspaceOwner = {
  id: 'north', checkout: 'one', features: [{id:'atlas', name:'Atlas', description:'Includes a trail map.',
    canonicalFile:'atlas.md', tags:[],openQuestions:[]}],
  projects:[{id:'P',name:'Trail map',status:'paused',features:[],files:[]}],
  tasks: [task, {...task,id:'B',text:'Choose a palette',tags:['trail_map'],questions:['Which color?'],status:'open',
    dependencies:[{type:'depends_on',taskId:'A'}],paths:['paint.ts']},
    {...task,id:'C',text:'Build trail mapping'}, {...task,id:'D',text:'Other task',evidence:[],receiptCount:0}],
  files:[{path:'old/trailMap',status:'suppressed',tags:[],comments:0,related:[]},
    {path:'atlas.md', feature:'atlas', tags:[],comments:0,related:[]},
    {path:'other.ts',feature:'atlas',tags:[],comments:0,related:[]}],
};
const view: WorkspaceData = { name:'Routing',readAt:'2026-01-03', owners:[owner] };
const topic = {name:'Trail map'};

it('can reuse a checked reference from another review without interpreting the whole guide as a feature match',()=>{
  const guide:FeatureReviewData = {
    name:'Sample', owner:'north',group:'Study',summary:'Summary',reference:'notes.md',hold:'Review',
    previews:[],files:{
      a:{title:'Screen',detail:'View',path:'app/trail-map/Screen.ts'},
      b:{title:'Scale',detail:'Scale',path:'app/scales.ts'},
    },
    steps:[{ name:'Zoom',title:'Zoom',status:'Review',by:'Team',summary:'Compare',action:'Open',
      prompt:'Size?',note:'Check',evidence:[],section:'Sizes',current:false,files:['a','b'],tasks:[],
      links:[{from:'a',to:'b',line:4}],linkTitle:'Scale',impact:'Check sizes' }],
  };
  expect(relatedSteps(guide,topic)[0].links[0].line).toBe(4);
  expect(relatedSteps(guide,{name:'trail'})).toEqual([]);
  expect(relatedSteps(guide,{...topic,owner:'south'})).toEqual([]);
  expect(relatedSteps(guide,{...topic,featureId:'trail_map'})).toEqual([]);
});

it('works without a guide, prioritizes open actions and keeps evidence separate from mentions',()=>{
  const review=topicReview(view,workspaceRows(view),topic,false);
  expect(review.tasks.map(t=>[t.row.task.id,t.match])).toEqual([['B','Tag'],['A','Mention']]);
  expect(review.tasks[0].row.project?.status).toBe('paused');
  expect(review.questions[0].text).toBe('Which color?');
  expect(review.dependencies[0].link.taskId).toBe('A');
  expect(review.decisions).toHaveLength(0);
  expect(review.features[0].match).toBe('Mention');
  expect(review.files.map(f=>f.path)).toEqual(['atlas.md','paint.ts','old/trailMap']);
  expect(review.files[1].card).toBeUndefined();
  expect(review.files[2].card?.status).toBe('suppressed');
  expect(review.active).toHaveLength(1);
  expect(review.receipts).toBe(2);
});

it('can remove the editorial layer and never applies one owner’s routes to another owner',()=>{
  const data = {...view,owners:[owner,{...owner,id:'south'}],
    outline:{owner:'north',reference:'index.md',areas:[{name:'Trail map',check:'Inspect labels',evidence:'Old study',routes:['D']}]}};
  const rows=workspaceRows(data);
  const review=topicReview(data,rows,topic,false);
  expect(review.tasks).toHaveLength(5);
  expect(review.area?.check).toBe('Inspect labels');
  expect(review.tasks.filter(t=>t.match==='Owner route').map(t=>t.row.owner.id)).toEqual(['north']);
  const plain=topicReview(data,rows,topic,true);
  expect(plain.area).toBeUndefined();
  expect(plain.tasks).toHaveLength(4);
  expect(plain.direct).toBe(2);
  expect(plain.mentions).toBe(2);
});

it('opens a single owner feature without expanding text hits or equal names in other maps',()=>{
  const data={...view,owners:[owner,{...owner,id:'south'}]};
  const result=topicReview(data,workspaceRows(data),{name:'Atlas',featureId:'atlas',owner:'south'},false);
  expect(result.tasks).toHaveLength(0);
  expect(result.features.map(f=>f.owner.id)).toEqual(['south']);
  expect(result.files.map(f=>f.path)).toEqual(['atlas.md','other.ts']);
  expect(topicReview(data,workspaceRows(data),{name:'    '},true).tasks).toHaveLength(0);
});

it('follows one hop from assigned files, retains the owner and suggests only local, relevant files',()=>{
  const north:WorkspaceOwner={...owner,
    features:[{id:'atlas',name:'Atlas',tags:['map'],canonicalFile:'atlas.md',
      openQuestions:['Which map labels fit a hill climb?', 'Which map fits?']}],
    files:[
      {path:'climb.ts',feature:'atlas',tags:['hill_climb'],comments:0,related:[{path:'shared.ts',relation:'fed-by'}]},
      {path:'shared.ts',feature:'library',tags:['hill_climb'],comments:0,related:[{path:'far.ts'}]},
      {path:'atlas.md',feature:'atlas',tags:['map'],comments:0,related:[{path:'climb.ts'}]},
      {path:'old.ts',feature:'atlas',tags:['hill_climb'],comments:0,status:'suppressed',related:[{path:'obsolete.ts'}]},
    ],
    tasks:[{...task,tags:['atlas']},{...task,id:'T',paths:['shared.ts']}],
  };
  const data={...view,owners:[north,{...north,id:'south'}]};
  const result=topicReview(data,workspaceRows(data),{owner:'north',featureId:'atlas',name:'Atlas'},true);
  expect(result.files.map(f=>f.path)).toEqual(['atlas.md','climb.ts','shared.ts','old.ts']);
  expect(result.files[2]).toMatchObject({match:'fed-by',via:'climb.ts'});
  expect(result.tasks.map(t=>t.row.task.id)).toEqual(['A']);
  expect(result.questions[0].hints.map(h=>h.file.path)).toEqual(['climb.ts']);
  expect(result.questions[1].hints).toEqual([]);
  const incidental=topicReview(data,workspaceRows(data),{name:'hill climb'},true);
  expect(incidental.questions).toEqual([]);
});
