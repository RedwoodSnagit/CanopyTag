import { describe, it, expect } from 'vitest';
import { buildHealth } from '../health';
import { buildQuery } from '../query';
import { getDimensionWarnings, buildContext, parseContextArgs } from '../context';
import type { Canopy, FileCanopy } from '../../shared/types';

describe('parseContextArgs', () => {
  it('rejects unknown options instead of treating their values as file paths', () => {
    expect(() => parseContextArgs(['--budget', '900']))
      .toThrow(/Unknown option '--budget'/);
  });

  it('keeps explicit file positionals and supported options', () => {
    const parsed = parseContextArgs(['src/core.ts', '--depth', '3']);
    expect(parsed.positionals).toEqual(['src/core.ts']);
    expect(parsed.values.depth).toBe('3');
  });
});

// ---- getDimensionWarnings ----

describe('getDimensionWarnings', () => {
  it('returns no warnings for ideas (threshold 0)', () => {
    const fc: FileCanopy = {
      authorityLevel: 'idea',
      validity: 1, clarity: 1, completeness: 1, stability: 1,
    };
    expect(getDimensionWarnings(fc)).toEqual([]);
  });

  it('returns no warnings when all scores meet threshold', () => {
    const fc: FileCanopy = {
      authorityLevel: 'specification',
      validity: 4, clarity: 3, completeness: 3, stability: 3,
    };
    expect(getDimensionWarnings(fc)).toEqual([]);
  });

  it('flags dimensions below minimum for specification (threshold 3)', () => {
    const fc: FileCanopy = {
      authorityLevel: 'specification',
      validity: 5, clarity: 4, completeness: 2, stability: 2,
    };
    const warnings = getDimensionWarnings(fc);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toEqual({ dimension: 'completeness', score: 2, minimum: 3 });
    expect(warnings[1]).toEqual({ dimension: 'stability', score: 2, minimum: 3 });
  });

  it('flags dimensions below minimum for standard (threshold 4)', () => {
    const fc: FileCanopy = {
      authorityLevel: 'standard',
      validity: 5, clarity: 3, completeness: 5, stability: 4,
    };
    const warnings = getDimensionWarnings(fc);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toEqual({ dimension: 'clarity', score: 3, minimum: 4 });
  });

  it('skips dimensions with no score', () => {
    const fc: FileCanopy = {
      authorityLevel: 'guideline',
      validity: 3,
      // clarity, completeness, stability undefined
    };
    expect(getDimensionWarnings(fc)).toEqual([]);
  });

  it('returns no warnings when no authority level', () => {
    const fc: FileCanopy = { validity: 1, clarity: 1 };
    expect(getDimensionWarnings(fc)).toEqual([]);
  });
});

// ---- buildContext ----

const TEST_CANOPY: Canopy = {
  version: 1,
  repoRoot: '.',
  lastModifiedAt: '2026-03-27T12:00:00Z',
  files: {
    'src/core.ts': {
      summary: 'Core module with the main logic.',
      authorityLevel: 'specification',
      status: 'active',
      lastReviewed: '2026-04-19',
      validity: 5,
      clarity: 4,
      completeness: 2,
      stability: 3,
      scoresReviewed: false,
      featureId: 'engine',
      tags: ['core', 'critical'],
      todos: [
        {
          id: 'T-001',
          text: 'Handle edge case in parser',
          priority: 2,
          status: 'open',
          createdAt: '2026-03-20T10:00:00Z',
          createdBy: { role: 'human', name: 'jeff' },
        },
        {
          id: 'T-002',
          text: 'Already done',
          priority: 3,
          status: 'done',
          createdAt: '2026-03-19T10:00:00Z',
          createdBy: { role: 'agent', name: 'claude' },
        },
      ],
      relatedFiles: [
        { path: 'src/types.ts', closeness: 5, relation: 'fed-by' as const },
        { path: 'src/utils.ts', closeness: 3 },
        { path: 'docs/spec.md', closeness: 2, relation: 'doc-for' as const },
      ],
    },
    'src/types.ts': {
      summary: 'Type definitions.',
      authorityLevel: 'standard',
      status: 'active',
      validity: 5,
      clarity: 5,
      completeness: 4,
      stability: 4,
      scoresReviewed: true,
      featureId: 'engine',
      tags: ['core'],
    },
    'src/helper.ts': {
      summary: 'Helper utilities for the engine.',
      authorityLevel: 'guideline',
      status: 'active',
      validity: 3,
      clarity: 2,
      completeness: 1,
      stability: 3,
      scoresReviewed: false,
      featureId: 'engine',
      tags: ['utilities'],
    },
    'docs/readme.md': {
      summary: 'Project readme.',
      authorityLevel: 'guideline',
      status: 'active',
      featureId: 'docs',
      tags: ['docs'],
    },
  },
  features: {
    engine: {
      name: 'Core Engine',
      description: 'The main processing pipeline.',
      status: 'active',
      canonicalFile: 'docs/engine.md',
      owners: [{ role: 'human', name: 'jeff' }],
      openQuestions: ['Should parser recovery be documented as part of the feature contract?'],
      promotionStatus: 'endorsed',
    },
    docs: { name: 'Documentation' },
  },
};

describe('buildContext — file mode', () => {
  it('keeps an absent lifecycle status unset instead of implying active material', () => {
    const canopy: Canopy = {
      version: 1, repoRoot: '', lastModifiedAt: '', features: {},
      files: { 'docs/candidate.md': { summary: 'Classification only.' } },
    };
    const out = buildContext(canopy, { file: 'docs/candidate.md' });
    expect(out).toContain('docs/candidate.md — unclassified (status unset)');
    expect(canopy.files['docs/candidate.md'].status).toBeUndefined();
  });

  it('renders file header, summary, and tags', () => {
    const out = buildContext(TEST_CANOPY, { file: 'src/core.ts' });
    expect(out).toContain('src/core.ts — specification (active)');
    expect(out).toContain('Core module with the main logic.');
    expect(out).toContain('Tags: core, critical');
  });

  it('shows review drift when the file or close relations changed after review', () => {
    const out = buildContext(TEST_CANOPY, {
      file: 'src/core.ts',
      gitDates: new Map([
        ['src/core.ts', '2026-04-20'],
        ['src/types.ts', '2026-04-18'],
      ]),
    });
    expect(out).toContain('Review: Review Drift');
  });

  it('shows dimension warnings for scores below authority threshold', () => {
    const out = buildContext(TEST_CANOPY, { file: 'src/core.ts', ratings: true });
    expect(out).toContain('⚠ completeness: 2/5 — below 3 expected for specification');
    expect(out).not.toContain('⚠ validity');  // 5 is above threshold
    expect(out).not.toContain('⚠ clarity');   // 4 is above threshold
  });

  it('distinguishes missing review flags from unrated files across reads', () => {
    const data: Canopy = { ...TEST_CANOPY, files: {
      'one.ts': { featureId: 'engine', authorityLevel: 'specification', validity: 5 },
      'none.ts': { featureId: 'engine', authorityLevel: 'idea', scoresReviewed: false },
      'other.ts': { featureId: 'engine', authorityLevel: 'idea', stability: 2, scoresReviewed: true },
    } };
    for (const opts of [{ file: 'one.ts' }, { files: ['one.ts', 'other.ts'] }, { feature: 'engine' }]) {
      const context = buildContext(data, opts);
      expect(context).toContain('one.ts');
      expect(context).not.toMatch(/scores|ratings|weakest dimension|dimension warning/i);
    }
    expect(buildQuery(data, { feature: 'engine' }, { detail: 2 }).text).not.toContain('partial ratings');
    expect(buildContext(data, { file: 'one.ts', ratings: true })).toContain('scores not human-reviewed');
    expect(buildContext(data, { file: 'none.ts', ratings: true })).not.toContain('scores not human-reviewed');
    const group = buildContext(data, { feature: 'engine', ratings: true });
    expect(group).toContain('1/3 files have unreviewed scores');
    expect(group).not.toContain('⚠');
    expect(group).toContain('validity: 5.0 (1/3)');
    expect(group).not.toContain('Weakest dimension');
    const report = buildHealth(data, {}, false);
    expect(report).toContain('1/4 unreviewed');
    expect(report).toContain('2 partial, 1 unscored');
    expect(report).not.toContain('12-20');
    const query = buildQuery(data, { feature: 'engine' }, { detail: 2, ratings: true }).text;
    expect(query).toContain('partial ratings 1/4 (unreviewed)');
    expect(query).not.toContain('underscored');
  });

  it('reports rating provenance separately from a below-threshold warning', () => {
    const out = buildContext(TEST_CANOPY, { file: 'src/core.ts', ratings: true });
    expect(out).toContain('scores not human-reviewed');
    expect(out).not.toContain('⚠ scores');
    expect(out).toContain('⚠ completeness');
  });

  it('does not show unreviewed warning for reviewed files', () => {
    const out = buildContext(TEST_CANOPY, {
      file: 'src/types.ts', ratings: true,
      gitDates: new Map([['src/types.ts', '2026-03-20']]),
    });
    expect(out).toContain('Review: Unknown');
    expect(out).not.toContain('unreviewed');
  });

  it('shows open TODOs but not done ones', () => {
    const out = buildContext(TEST_CANOPY, { file: 'src/core.ts' });
    expect(out).toContain('T-001(P2)');
    expect(out).not.toContain('T-002');
  });

  it('shows relations filtered by depth', () => {
    // Default depth 4: only closeness >= 4
    const out4 = buildContext(TEST_CANOPY, { file: 'src/core.ts' });
    expect(out4).toContain('src/types.ts');
    expect(out4).not.toContain('src/utils.ts');     // closeness 3
    expect(out4).not.toContain('docs/spec.md');     // closeness 2

    // Depth 2: closeness >= 2
    const out2 = buildContext(TEST_CANOPY, { file: 'src/core.ts', depth: 2 });
    expect(out2).toContain('src/types.ts');
    expect(out2).toContain('src/utils.ts');
    expect(out2).toContain('docs/spec.md');
  });

  it('returns error for unknown file', () => {
    const out = buildContext(TEST_CANOPY, { file: 'nonexistent.ts' });
    expect(out).toContain('No annotation found');
  });

  it('renders active lifecycle warnings and hides resolved marks', () => {
    const canopy: Canopy = {
      ...TEST_CANOPY,
      files: {
        ...TEST_CANOPY.files,
        'docs/alpha.md': {
          summary: 'Temporary alpha contract.',
          authorityLevel: 'specification',
          lifecycleMarks: [
            {
              id: 'LM-001',
              type: 'temporary_contract',
              reason: 'Review the alpha behavior after onboarding.',
              createdAt: '2026-07-01T00:00:00Z',
              createdBy: 'human',
              expiresAt: '2026-07-15',
            },
            {
              id: 'LM-002',
              type: 'review_needed',
              state: 'resolved',
              reason: 'Historical review request.',
              createdAt: '2026-06-01T00:00:00Z',
              createdBy: 'human',
              resolvedAt: '2026-06-15T00:00:00Z',
            },
          ],
        },
      },
    };

    const out = buildContext(canopy, { file: 'docs/alpha.md', asOfDate: '2026-07-16' });
    expect(out).toContain('Lifecycle: EXPIRED temporary contract [LM-001]');
    expect(out).toContain('Review the alpha behavior after onboarding.');
    expect(out).not.toContain('LM-002');
  });

  it('renders malformed lifecycle metadata as INVALID instead of throwing', () => {
    const canopy: Canopy = {
      ...TEST_CANOPY,
      files: {
        ...TEST_CANOPY.files,
        'docs/broken.md': {
          lifecycleMarks: { unexpected: true } as any,
        },
      },
    };

    const out = buildContext(canopy, { file: 'docs/broken.md', asOfDate: '2026-07-16' });
    expect(out).toContain('Lifecycle: INVALID lifecycle mark');
    expect(out).toContain('lifecycle_marks must be an array; received object');
  });
});

describe('buildContext — feature mode', () => {
  it('renders feature header and description', () => {
    const out = buildContext(TEST_CANOPY, { feature: 'engine' });
    expect(out).toContain('# Core Engine');
    expect(out).toContain('The main processing pipeline.');
    expect(out).toContain('Feature: status: active, promotion: endorsed');
    expect(out).toContain('Start: docs/engine.md');
    expect(out).toContain('Owners: human:jeff');
    expect(out).toContain('Open questions:');
  });

  it('shows aggregate dimension averages', () => {
    const out = buildContext(TEST_CANOPY, { feature: 'engine', ratings: true });
    expect(out).toContain('Avg scores:');
    expect(out).toContain('Weakest dimension:');
  });

  it('shows unreviewed count', () => {
    const out = buildContext(TEST_CANOPY, { feature: 'engine', ratings: true });
    // core.ts and helper.ts are unreviewed, types.ts is reviewed
    expect(out).toContain('2/3 files have unreviewed scores');
  });

  it('shows dimension warnings count', () => {
    const out = buildContext(TEST_CANOPY, { feature: 'engine', ratings: true });
    // core.ts: completeness=2 < 3 (1 warning), helper.ts: completeness=1 < 2 (1 warning)
    // helper.ts clarity=2 is NOT a warning (guideline threshold is 2, not above)
    expect(out).toMatch(/2 dimension warnings/);
  });

  it('includes all feature files sorted by authority', () => {
    const out = buildContext(TEST_CANOPY, { feature: 'engine' });
    const typePos = out.indexOf('src/types.ts');
    const corePos = out.indexOf('src/core.ts');
    const helperPos = out.indexOf('src/helper.ts');
    // standard > specification > guideline
    expect(typePos).toBeLessThan(corePos);
    expect(corePos).toBeLessThan(helperPos);
  });

  it('collects open TODOs at the end', () => {
    const out = buildContext(TEST_CANOPY, { feature: 'engine' });
    expect(out).toContain('Open TODOs:');
    expect(out).toContain('T-001 P2');
  });

  it('handles unknown feature gracefully', () => {
    const out = buildContext(TEST_CANOPY, { feature: 'nonexistent' });
    expect(out).toContain('No annotated files');
  });
});
