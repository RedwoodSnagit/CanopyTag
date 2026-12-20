import { describe, expect, it } from 'vitest';
import { buildTrace, formatTrace } from '../src/cli/context-trace.js';
import { buildContext } from '../src/cli/context.js';
import { buildGlance } from '../src/cli/glance.js';
import { task, day, NOW, glanceFixture } from '../src/cli/__tests__/glance-fixture.js';

function sample() {
  const { canopy } = glanceFixture();
  const target = task('RT-099', 'Review #14. See acme/other#15, #14 and not RT-003.', {
    tags: ['water', 'decision'],
    resources: [{ kind: 'pull_request', role: 'implements', ref: '#16' }],
    sourceComment: { file: 'src/reason.ts', commentId: 'C-1', createdAt: day(-1) },
  });
  canopy.projects!['PRJ-001'].todos = [target];
  const hidden = task('RT-100', 'Keep checks local', { tags: ['water', 'decision'], openQuestions: ['Which site?'] });
  canopy.files['src/hidden.ts'] = { todos: [hidden] };
  canopy.files['src/reason.ts'] = {
    tags: ['water'],
    comments: [{ id: 'C-1', type: 'finding', createdAt: day(-1), author: 'human', text: 'Field readings drift.' }],
  };
  return { canopy, target, hidden };
}

describe('context --trace', () => {
  it('separates source identity, structured links, mentions and tag leads without recursion', () => {
    const { canopy } = sample();
    const before = structuredClone(canopy);
    const report = buildTrace(canopy, 'RT-099');
    expect(report.references).toEqual([
      { ref: 'RT-099', basis: 'direct' }, { ref: '#16', basis: 'linked' }, { ref: '#14', basis: 'mention' },
    ]);
    expect(report.results[0]).toMatchObject({ source: 'src/reason.ts', text: 'Field readings drift.' });
    expect(report.results.at(-1)).toMatchObject({ basis: 'tag', text: 'Keep checks local' });
    expect(report.results.some(r => r.source.includes('RT-003'))).toBe(false);
    expect(buildTrace(canopy,'#1').total).toBe(0);
    expect(buildTrace(canopy,'#15').total).toBe(0);
    expect(buildTrace(canopy,'#14').results[0].basis).toBe('mention');
    expect(buildTrace(canopy,'#16').results[0].basis).toBe('linked');
    expect(canopy).toEqual(before);
  });

  it('does not substitute a newer source with the same comment id', () => {
    const { canopy, target } = sample();
    target.sourceComment!.createdAt = day(-7);
    const report = formatTrace(buildTrace(canopy, target.id));
    expect(report).toContain('identity changed');
    expect(report).not.toContain('Field readings drift');
  });

  it('keeps completed decisions and unresolved questions visible without asserting a hold', () => {
    const { canopy, hidden } = sample();
    hidden.status = 'done';
    hidden.receipts = [{ id: 'AR-01', kind: 'decision', outcome: 'accepted', summary: 'Use the hill site',
      actor: 'human', recordedAt: day(-1) }];
    const report = formatTrace(buildTrace(canopy, '.\\src\\hidden.ts'));
    expect(report).toContain('Which site?');
    expect(report).toContain('Use the hill site');
    expect(report).toContain('done');
    expect(buildContext(canopy, {file:'src/reason.ts'})).toContain('context --trace');
    expect(buildContext(canopy, {files:['src/reason.ts','src/hidden.ts']})).not.toContain('context --trace');
  });

  it('gives a scope cue without treating a file question as assigned human work', () => {
    const { canopy } = sample();
    const glance = buildGlance({canopy, label:'example', now:NOW, since:new Date(day(-4))});
    expect(glance.lines.join('\n')).toContain('context --trace RT-100');
    expect(glance.needsYou.join(' ')).not.toContain('RT-100');
  });

  it('paginates whole rows, including when many tasks share a tag', () => {
    const { canopy } = sample();
    for (let i=0;i<33;i++) canopy.files['src/'+i] = {
      todos:[task('X-'+i,'long\n'+'x'.repeat(500),{tags:['water','decision']})],
    };
    const rows: string[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page = buildTrace(canopy,'RT-099',offset);
      expect(formatTrace(page).length).toBeLessThan(1600);
      expect(page.results.length).toBeGreaterThan(0);
      rows.push(...page.results.filter(x=>x.source.startsWith('X-')).map(x=>x.source));
      offset=page.nextOffset;
    }
    expect(new Set(rows).size).toBe(33);
    expect(rows).toHaveLength(33);
  });

  it('recovers correction notes even when they are labelled improvements', () => {
    const { canopy } = sample();
    canopy.files['picker.ts'] = { comments: [
      { id:'C-2', type:'note', text:'First proposal', author:'agent', createdAt:day(-9) },
      { id:'C-3', type:'improvement', text:'Use the newer picker', author:'human', createdAt:day(-2) },
    ] };
    expect(buildContext(canopy, { file:'picker.ts' })).toContain('context --trace');
    const result = buildTrace(canopy, 'picker.ts');
    expect(result.results.map(r=>r.text)).toEqual(['Use the newer picker','First proposal']);
    expect(result.results[0].reason).toContain('C-3');
    expect(buildContext(canopy, { file:'unknown.ts' })).not.toContain('context --trace');
  });

  it('bounds links in JSON and honors a larger reading budget without changing order', () => {
    const { canopy, target } = sample();
    target.text = Array.from({length: 60}, (_,i) => '#' + (i+100)).join(' ');
    const small = buildTrace(canopy, target.id, 0, 500);
    const large = buildTrace(canopy, target.id, 0, 2400);
    expect(small.references.length).toBeLessThan(large.references.length);
    expect(large.results.slice(0,small.results.length)).toEqual(small.results);
    expect(small.project).toBe('PRJ-001');
    expect(() => buildTrace(canopy, target.id, 0, 20)).toThrow(/budget/);
  });

  it('avoids cross-task guesses for ambiguous or missing ids', () => {
    const { canopy, hidden } = sample();
    hidden.id = 'RT-099';
    expect(() => buildTrace(canopy,'RT-099')).toThrow(/Ambiguous/);
    expect(() => buildTrace(canopy,'RT-09')).toThrow(/exact/);
    expect(() => buildTrace(canopy,'#99',-1)).toThrow(/Offset/);
    expect(buildTrace(canopy,'#999999').results).toEqual([]);
  });
});
