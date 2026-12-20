import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import Fastify from 'fastify';
import { readWorkspace, registerWorkspace } from '../src/backend/routes/workspace';
import { reviewLinks, reviewTaskRow } from '../src/shared/feature-review';
import { workspaceRows } from '../src/shared/workspace';
import { readFeature } from '../src/backend/lib/feature-review';

let root:string, config:string, guide:string;
const png = Buffer.from('89504e470d0a1a0a', 'hex');
const owner = 'example';
const reference = 'Decision.md';
const doc = 'Work paused\n## Readability\nKeep the\nlarge targets.\n## Other\nSmall labels.';
const card = { name:'Overview', owner, group:'Examples', summary:'A study', reference,
  hold:'Paused', holdEvidence:'Work paused', referenceSha256:createHash('sha256').update(doc).digest('hex'),
  files: {
    a:{path:'list.ts',title:'List',detail:'Lists options',marker:'options'},
    b:{path:'options.ts',title:'Options',detail:'Available sizes',marker:'sizes'},
  },
  previews:[{name:'Example',path:'study.png',hash:createHash('sha256').update(png).digest('hex')}],
  steps:[{ name:'Read', title:'Reading', action:'Review', by:'Author', status:'Selected',
    summary:'Type size', section:'Readability', prompt:'Test?', note:'Check size.',
    evidence:['Keep the large targets.'], tasks:[{scope:'P',id:'T',title:'Review size'}],
    files:['a','b'], links:[['a','b']], linkTitle:'Shared sizes',impact:'Shared with list' }],
};

beforeEach(() => {
  root=fs.mkdtempSync(path.join(os.tmpdir(),'review-'));
  const app=path.join(root,'app');
  fs.mkdirSync(path.join(app,'canopytag'),{recursive:true});
  fs.writeFileSync(path.join(app,'canopytag/canopy.json'),JSON.stringify({version:1,files:{}}));
  fs.writeFileSync(path.join(app,'list.ts'),"import {sizes} from './options'\n// never send this text");
  fs.writeFileSync(path.join(app,'options.ts'),'export const sizes = []');
  fs.writeFileSync(path.join(root,reference),doc);
  fs.writeFileSync(path.join(root,'study.png'),png);
  guide=path.join(root,'guide.json');
  fs.writeFileSync(guide,JSON.stringify(card));
  config=JSON.stringify({name:'Workspace',owners:[{id:owner,root:app}],review:{guide,evidenceRoot:root,owner}});
});
afterEach(()=>fs.rmSync(root,{recursive:true,force:true}));

it('checks a scoped decision and source relationship without publishing source, absolute paths or unrelated text',()=>{
  const v=readWorkspace(config);
  expect(v.feature?.steps[0]).toMatchObject({current:true,links:[{from:'a',to:'b',line:1}]});
  expect(v.feature?.files.a.line).toBe(1);
  expect(JSON.stringify(v)).not.toMatch(/never send|Small labels|guide\.json/);
  fs.writeFileSync(path.join(root,reference),'## Other\nKeep the large targets.');
  fs.writeFileSync(path.join(root,'app/list.ts'),"import {sizes} from './elsewhere'");
  const changed=readWorkspace(config).feature!;
  expect(changed.steps[0].current).toBe(false);
  expect(changed.hold).toBe('Recheck work hold');
  expect(changed.steps[0].links[0].line).toBeUndefined();
  expect(changed.files.a.line).toBeUndefined();
});

it('keeps tasks accessible if the guide is broken and rejects redirected references',()=>{
  const bad = JSON.parse(JSON.stringify(card));
  bad.files.a.path='../app/options.ts';
  bad.previews[0].path='../study.png';
  fs.writeFileSync(guide,JSON.stringify(bad));
  const feature=readFeature(JSON.parse(config).review,path.join(root,'app'));
  expect(feature.files.a.line).toBeUndefined();
  expect(feature.previews[0].available).toBe(false);
  fs.writeFileSync(guide,'{}');
  const result=readWorkspace(config);
  expect(result.owners[0].issue).toBeUndefined();
  expect(result.featureIssue).toBeTruthy();
});

it('limits previews to the exact approved PNG bytes on the same local origin', async ()=>{
  const app=Fastify();
  registerWorkspace(app,'127.0.0.1',config);
  const headers={'sec-fetch-site':'same-origin','x-canopy-workspace':'read'};
  const url='/api/workspace/preview/0';
  expect((await app.inject(url)).statusCode).toBe(403);
  expect((await app.inject({url:url+'1',headers})).statusCode).toBe(404);
  const res=await app.inject({url,headers});
  expect(res.headers['content-type']).toBe('image/png');
  expect(res.rawPayload).toEqual(png);
  fs.appendFileSync(path.join(root,'study.png'),'changed');
  expect((await app.inject({url,headers})).statusCode).toBe(404);
  await app.close();
});

it('accepts a text-only guide and an optional chart whose presentation comes from the owner', () => {
  const {previews, hold, holdEvidence, files, ...plain} = card;
  const {files:refs, tasks, links, impact, linkTitle, ...step} = card.steps[0];
  fs.writeFileSync(guide,JSON.stringify({...plain,steps:[step]}));
  const text = readWorkspace(config).feature!;
  expect(text.previews).toEqual([]);
  expect(text.hold).toBeUndefined();
  expect(text.steps[0]).toMatchObject({current:true,files:[],links:[],tasks:[]});
  expect(text.steps[0].chart).toBeUndefined();
  const chart = {label:'Storage by tier',caption:'Quarterly sample',bars:[
    {value:0,label:'0 GB',detail:'Archive'},
    {value:16,label:'16 GB',detail:'Active',color:'#a4632c'},
  ]};
  const setChart = (value:unknown) => fs.writeFileSync(guide,JSON.stringify({...plain,
    steps:[{...step,limit:'Local files only',chart:value}]}));
  setChart(chart);
  expect(readWorkspace(config).feature?.steps[0]).toMatchObject({limit:'Local files only',chart});
  setChart({...chart,bars:[{value:1,label:'Invalid',color:'url(example)'}]});
  expect(readWorkspace(config).featureIssue).toBeTruthy();
  setChart({...chart,bars:[]});
  expect(readWorkspace(config).featureIssue).toBeTruthy();
});

it('requires the reviewed revision even if a later correction preserves all original passages', () => {
  fs.appendFileSync(path.join(root,reference),'\n## Correction\nResume work and use smaller targets.');
  const changed = readWorkspace(config).feature!;
  expect(changed.referenceState).toBe('changed');
  expect(changed.steps[0].current).toBe(false);
  expect(changed.hold).toBe('Recheck work hold');
  fs.writeFileSync(guide,JSON.stringify({...card,referenceSha256:undefined}));
  expect(readWorkspace(config).feature).toMatchObject({referenceState:'unverified',steps:[{current:false}]});
  fs.unlinkSync(path.join(root,reference));
  expect(readWorkspace(config).feature).toMatchObject({referenceState:'unavailable',steps:[{current:false}]});
});

it('checks named follow-ups and an optional launch pin without hiding owner tasks', () => {
  const update = 'Later.md';
  const later = path.join(root,update);
  fs.writeFileSync(later,'Still applies');
  fs.writeFileSync(guide,JSON.stringify({...card,updates:[{reference:update,
    sha256:createHash('sha256').update('Still applies').digest('hex')}]}));
  const settings = JSON.parse(config);
  settings.review.guideSha256 = createHash('sha256').update(fs.readFileSync(guide)).digest('hex');
  const pinned = JSON.stringify(settings);
  expect(readWorkspace(pinned).feature?.steps[0].current).toBe(true);
  fs.appendFileSync(later,' with exceptions');
  expect(readWorkspace(pinned).feature).toMatchObject({referenceState:'changed',steps:[{current:false}]});
  fs.unlinkSync(later);
  expect(readWorkspace(pinned).feature?.referenceState).toBe('unavailable');
  fs.appendFileSync(guide,' ');
  const mismatch = readWorkspace(pinned);
  expect(mismatch.featureIssue).toBeTruthy();
  expect(mismatch.feature).toBeUndefined();
  expect(mismatch.owners[0].issue).toBeUndefined();
});

it('links a guide alias in both directions only within its owner and project, rejecting collisions', () => {
  const ticket = {id:'T-32', aliases:['T'], text:'Check size', status:'open', priority:2, created_at:'2026-01-01'};
  const project = {id:'P', name:'Example', status:'active', todos:[ticket]};
  fs.writeFileSync(path.join(root,'app/canopytag/canopy.json'),JSON.stringify({
    version:1, projects:{P:project, Q:{...project,id:'Q'}}, files:{P:{todos:[ticket]}},
  }));
  const view = readWorkspace(config);
  const feature = view.feature!;
  const ref = feature.steps[0].tasks[0];
  view.owners.push({...view.owners[0], id:'elsewhere'});
  const rows = workspaceRows(view);
  const origin = {kind:'project',scope:'P',id:'T-32'} as const;
  const row = reviewTaskRow(feature, ref, rows)!;
  expect(row).toMatchObject({owner:{id:owner}, task:{...origin,aliases:['T']}});
  expect(reviewTaskRow(feature, {...ref, id:'T-32'}, rows)).toBe(row);
  expect(reviewTaskRow(feature, {...ref, id:'t'}, rows)).toBeUndefined();
  expect(reviewLinks(feature, owner, origin, rows)).toMatchObject([{relation:'task',verified:true}]);
  expect(reviewLinks(feature, 'elsewhere', origin, rows)).toEqual([]);
  expect(reviewLinks(feature, owner, {...origin,scope:'Q'}, rows)).toEqual([]);
  for (const other of [{id:'T-33',aliases:['T']},{id:'T',aliases:[]}]) {
    const conflict = [...rows, {...row, task:{...row.task,...other}}];
    expect(reviewTaskRow(feature, ref, conflict)).toBeUndefined();
    expect(reviewLinks(feature, owner, origin, conflict)).toEqual([]);
    expect(reviewLinks(feature, owner, {...origin,id:other.id}, conflict)).toEqual([]);
  }
});

it('returns only owner-qualified actions and distinguishes a shared dependency from a direct file', () => {
  const feature = readWorkspace(config).feature!;
  const task = {kind:'project',scope:'P',id:'T'} as const;
  expect(reviewLinks(feature,'elsewhere',task)).toEqual([]);
  expect(reviewLinks(feature,owner,{...task,scope:'Q'})).toEqual([]);
  expect(reviewLinks(feature,owner,task)).toMatchObject([{relation:'task',verified:true}]);
  feature.files.a.path='src/list.ts';
  feature.steps.unshift({...feature.steps[0], name:'Related', files:['b'], tasks:[]});
  const file = {kind:'path',path:'src/list.ts'} as const;
  expect(reviewLinks(feature,owner,{...file,path:'list.ts'})).toEqual([]);
  expect(reviewLinks(feature,'elsewhere',file)).toEqual([]);
  expect(reviewLinks(feature,owner,{...file,path:'src\\list.ts'})).toMatchObject([
    {index:1,relation:'file',verified:true},{index:0,relation:'dependency',verified:true},
  ]);
  feature.steps[0].links[0].line=undefined;
  expect(reviewLinks(feature,owner,file)[1].verified).toBe(false);
  feature.files.alias = feature.files.a;
  expect(reviewLinks(feature,owner,file)).toEqual([]);
});
