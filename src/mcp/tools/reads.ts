import { projectResolver } from '../../shared/project-ids.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { readActiveWork, resolveActiveWorkPath } from '../../backend/lib/active-work.js';
import { readAgentManifest, resolveAgentManifestPath } from '../../backend/lib/agent-manifest.js';
import { readCanopy, readRepoArchive, withCanopyMetadataLock } from '../../backend/lib/canopy.js';
import {
  resolveCanopyPath, resolveRepoRoot,
  parseBaseFilters,
  type FileFilters, type SortKey,
} from '../../cli/shared.js';
import { buildStats } from '../../cli/stats.js';
import { buildLs } from '../../cli/ls.js';
import { buildQuery } from '../../cli/query.js';
import { buildFocus, formatFocus, MAX_FOCUS_LIMIT, MAX_FOCUS_PATHS } from '../../cli/focus.js';
import { buildContext } from '../../cli/context.js';
import { buildCompare } from '../../cli/compare.js';
import { buildAssessment, compareAssessments, repoPath } from '../../cli/assess.js';
import { reviewKinds } from '../../shared/assessment.js';
import { healthReport } from '../../cli/health.js';
import { buildTodoHistory, buildTodos } from '../../cli/todos.js';
import { buildComments, renderComments, COMMENT_TYPES } from '../../cli/comments.js';
import { buildProjectDetail, buildProjects } from '../../cli/projects.js';
import { buildStatusReports, glanceForRepo, loadPullRequests, parseSince, renderStatus } from '../../cli/status.js';
import { buildAgentManifestReport } from './agent-manifest.js';
import { buildTags, buildTagHealth, readTagVocabularyForCanopy } from './tags.js';
import { walkGraph, renderGraphTree } from '../../cli/graph.js';
import { readAnalytics, writeAnalytics, incrementFile, resolveAnalyticsPath } from '../../backend/lib/analytics.js';
import path from 'node:path';
import { discoverRepoFiles, buildCoverage, resolveRepoPathKind } from '../../cli/coverage.js';
import {
  readScopeMembershipProposalArtifact,
  resolveScopeMembershipProposalPath,
} from '../../backend/lib/scope-proposals.js';
import { buildDoctorFromRepo, renderDoctorText } from '../../cli/doctor.js';

const DETAIL_ALIASES: Record<string, number> = {
  low: 1, medium: 2, 'medium-high': 3, high: 4, full: 5,
};

// Common filter params (reused across tools)
const filterParams = {
  feature: z.string().optional().describe('Filter by feature ID'),
  tag: z.string().optional().describe('Filter by tag'),
  kind: z.string().optional().describe('Filter by file kind: doc, code, test, config, asset, data'),
  unreviewed: z.boolean().optional().describe('Only files with unreviewed scores'),
  surprising: z.boolean().optional().describe('Only files tagged surprising or with finding comments'),
};

/** Map MCP params to the format parseBaseFilters expects */
function buildFilters(params: Record<string, any>): FileFilters {
  const values: Record<string, unknown> = {};
  if (params.feature) values.feature = params.feature;
  if (params.tag) values.tag = params.tag;
  if (params.kind) values.kind = params.kind;
  if (params.unreviewed) values.unreviewed = true;
  if (params.surprising) values.surprising = true;
  if (params.tagged_after) values['tagged-after'] = params.tagged_after;
  if (params.tagged_before) values['tagged-before'] = params.tagged_before;
  if (params.git_after) values['git-after'] = params.git_after;
  if (params.git_before) values['git-before'] = params.git_before;
  return parseBaseFilters(values);
}

export function registerReadTools(server: McpServer): void {
  function trackFiles(paths: (string | undefined)[]): void {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const analyticsPath = resolveAnalyticsPath();
      const analytics = readAnalytics(analyticsPath);
      for (const p of paths) {
        if (p) incrementFile(analytics, p, 'canopyQueryCount', today);
      }
      writeAnalytics(analyticsPath, analytics);
    } catch { /* analytics must never break tool responses */ }
  }

  server.tool(
    'canopytag_comments',
    'Read existing canopy.files card comments newest-first with bounded results; card keys can identify files or directories. Unknown legacy chronology stays eligible unless since is set. Does not edit comments, review state, archives, or analytics.',
    {
      since: z.string().optional().describe('Inclusive YYYY-MM-DD UTC day or ISO timestamp with Z/offset; excludes unknown dates'),
      author: z.string().min(1).optional().describe('Exact author name, case-insensitive'),
      role: z.enum(['human', 'agent']).optional().describe('Author role, including legacy role-only attribution'),
      type: z.enum(COMMENT_TYPES).optional(),
      search: z.string().min(1).optional().describe('Case-insensitive substring of comment text only'),
      file: z.string().min(1).optional().describe('Exact repository-relative canopy.files card key (file or directory)'),
      feature: z.string().min(1).optional().describe('Exact feature ID, case-insensitive'),
      limit: z.number().int().min(1).max(100).optional().describe('Maximum comments (default: 15)'),
      format: z.enum(['text', 'json']).optional().describe('JSON retains complete comment text and omission counts'),
    },
    async (params) => {
      try {
        const result = buildComments(readCanopy(resolveCanopyPath()), params);
        return { content: [{ type: 'text' as const, text: params.format === 'json' ? JSON.stringify(result, null, 2) : renderComments(result) }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  // 1. canopytag_stats
  server.tool(
    'canopytag_stats',
    'Start here. Shows file counts by kind, authority distribution, and open TODOs.',
    { ...filterParams },
    async (params) => {
      try {
        const repoRoot = resolveRepoRoot();
        const canopyPath = resolveCanopyPath();
        const canopy = readCanopy(canopyPath);
        const filters = buildFilters(params);
        return { content: [{ type: 'text' as const, text: buildStats(canopy, filters, repoRoot) }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  // 2. canopytag_ls
  server.tool(
    'canopytag_ls',
    'List annotated files, sorted and filtered. Good for finding high-authority or attention-needing files.',
    {
      ...filterParams,
      sort: z.enum(['authority', 'scores', 'stability', 'attention', 'modified', 'recent', 'name', 'todos', 'priority']).optional()
        .describe('Sort key (default: authority)'),
      limit: z.number().optional().describe('Max results (default: 10)'),
      tagged_after: z.string().optional().describe('Only files tagged after this date (YYYY-MM-DD)'),
      tagged_before: z.string().optional().describe('Only files tagged before this date (YYYY-MM-DD)'),
      git_after: z.string().optional().describe('Only files modified in git after this date'),
      git_before: z.string().optional().describe('Only files modified in git before this date'),
    },
    async (params) => {
      try {
        const repoRoot = resolveRepoRoot();
        const canopyPath = resolveCanopyPath();
        const canopy = readCanopy(canopyPath);
        const filters = buildFilters(params);
        const sort = (params.sort ?? 'authority') as SortKey;
        const limit = params.limit ?? 10;
        return { content: [{ type: 'text' as const, text: buildLs(canopy, filters, sort, limit, repoRoot) }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  // 3. canopytag_query
  server.tool(
    'canopytag_query',
    'Bounded authored catalogue search plus progressive exploration by feature, tag, or filter. Use browse to scan full authored summaries grouped by primary feature.',
    {
      ...filterParams,
      search: z.string().min(1).optional()
        .describe('Search authored path, title, summary, tags, feature metadata, open TODOs, active lifecycle reasons, and finding/warning comments'),
      project: z.string().optional().describe('Restrict direct file matches to one project ID or name'),
      browse: z.boolean().optional().describe('Group full authored summaries by primary feature and show original search ranks. Defaults to detail 1 and 40 direct files, capped at 100.'),
      detail: z.union([z.number().min(1).max(5), z.enum(['low', 'medium', 'medium-high', 'high', 'full'])]).optional()
        .describe('Detail level 1-5 or low/medium/medium-high/high/full (default medium, or low in browse)'),
      ratings: z.boolean().optional().describe('Include legacy rating flags'),
      relation: z.string().optional().describe('Filter connections by relation type'),
      sort: z.enum(['authority', 'scores', 'stability', 'attention', 'modified', 'recent', 'name', 'todos', 'priority']).optional(),
      limit: z.number().optional().describe('Maximum direct results (default 10, or 40 in browse)'),
      all: z.boolean().optional().describe('Show all results'),
    },
    async (params) => {
      try {
        const repoRoot = resolveRepoRoot();
        const canopyPath = resolveCanopyPath();
        const canopy = readCanopy(canopyPath);
        const filters = buildFilters(params);
        const rawDetail = params.detail;
        const detail = typeof rawDetail === 'string' ? (DETAIL_ALIASES[rawDetail] ?? 2) : (rawDetail ?? (params.browse ? 1 : 2));
        const { text, matchedPaths } = buildQuery(canopy, filters, {
          detail, ratings: params.ratings,
          relation: params.relation as any,
          search: params.search,
          sortKey: (params.sort ?? 'authority') as SortKey,
          limit: params.limit ?? (params.browse ? undefined : 10),
          showAll: params.all,
          repoRoot,
          project: params.project,
          browse: params.browse,
        });
        // Track only targeted queries (not full-repo unfiltered)
        if ((params.search || params.feature || params.tag || params.project) && matchedPaths.length > 0) {
          trackFiles(matchedPaths);
        }
        return { content: [{ type: 'text' as const, text }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  server.tool(
    'canopytag_focus',
    'Scan ranked captions for a question. Omit paths for catalogue search or supply the complete list from grep. Defaults to a page of about 2,400 caption characters. Set limit (1–100) for a specific count and repeat with the returned offset for more. Reads no source text.',
    {
      question: z.string().min(1),
      paths: z.array(z.string()).max(MAX_FOCUS_PATHS).optional().describe('Repo-relative filenames only. An empty list returns no hits.'),
      limit: z.number().int().min(1).max(MAX_FOCUS_LIMIT).optional(),
      offset: z.number().int().min(0).optional(),
    },
    async (params) => {
      try {
        const report = buildFocus(readCanopy(resolveCanopyPath()), params.question, {
          paths: params.paths, offset: params.offset, limit: params.limit, repoRoot: resolveRepoRoot(),
        });
        const shown = report.results.filter(row => row.annotated).map(row => row.path);
        if (shown.length) trackFiles(shown);
        return { content: [{ type: 'text' as const, text: formatFocus(report) }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    },
  );

  // 4. canopytag_context
  server.tool(
    'canopytag_context',
    'Compact context block for a file or feature, including active or invalid lifecycle warnings. Resolved lifecycle marks stay hidden. Inject into prompts.',
    {
      file: z.string().optional().describe('Single file path'),
      files: z.array(z.string()).optional().describe('Multiple file paths'),
      feature: z.string().optional().describe('Feature ID'),
      project: z.string().optional().describe('Project ID or name'),
      ratings: z.boolean().optional().describe('Include legacy rating warnings and feature averages'),
      surprising: z.boolean().optional().describe('Only surprising files'),
      depth: z.number().min(1).max(5).optional().describe('Detail depth (default: 4)'),
    },
    async (params) => {
      try {
        const repoRoot = resolveRepoRoot();
        const canopyPath = resolveCanopyPath();
        const canopy = readCanopy(canopyPath);
        const text = buildContext(canopy, {
          file: params.file,
          files: params.files,
          feature: params.feature,
          project: params.project,
          surprising: params.surprising,
          ratings: params.ratings,
          depth: params.depth,
          repoRoot,
        });
        // Track explicit file queries (feature-scoped calls are out of scope for tracking)
        const trackedPaths = [
          ...(params.file ? [params.file] : []),
          ...(params.files ?? []),
        ];
        if (trackedPaths.length > 0) trackFiles(trackedPaths);
        return { content: [{ type: 'text' as const, text }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  server.tool(
    'canopytag_assess',
    'Read decisions, holds, evidence and next checks for one file or exact live TODO. Supply file, file + todo, or project ID + todo.',
    {
      file: z.string().trim().min(1).optional(),
      project: z.string().trim().min(1).optional(),
      todo: z.string().trim().min(1).optional(),
      review: z.enum(reviewKinds).optional().describe('One short guided check. Omit full.'),
      full: z.boolean().optional().describe('Show all records and original wording'),
    },
    async ({ file, project, todo, full, review }) => {
      try {
        const root = resolveRepoRoot();
        const target = { file: file && repoPath(file, root), project, todo };
        const text = buildAssessment(readCanopy(resolveCanopyPath()), target, root, full, review);
        return { content: [{ type: 'text' as const, text }] };
      } catch (error) {
        return { content: [{ type: 'text' as const, text: (error as Error).message }], isError: true };
      }
    }
  );

  // 5. canopytag_compare
  server.tool(
    'canopytag_compare',
    'Compare exact files by authority, freshness, active or invalid lifecycle warnings, TODO pressure, and trust order. Use when deciding which source to trust between documents.',
    {
      files: z.array(z.string()).min(1).describe('File paths to compare'),
      ratings: z.boolean().optional().describe('Include legacy ratings and reviewed tie-breaks'),
      assessment: z.boolean().optional().describe('Compare scope and evidence in input order without scoring'),
      full: z.boolean().optional().describe('Show all assessment records'),
    },
    async (params) => {
      try {
        const repoRoot = resolveRepoRoot();
        const canopyPath = resolveCanopyPath();
        const canopy = readCanopy(canopyPath);
        if (params.assessment && params.ratings) throw new Error('Choose either ratings or assessment.');
        if (params.assessment) {
          const text = compareAssessments(canopy, params.files.map(file => repoPath(file, repoRoot)), repoRoot, params.full);
          return { content: [{ type: 'text' as const, text }] };
        }
        const { text, matchedPaths } = buildCompare(canopy, params.files, repoRoot, undefined, params.ratings);
        if (matchedPaths.length > 0) trackFiles(matchedPaths);
        return { content: [{ type: 'text' as const, text }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  // 6. canopytag_todos
  server.tool(
    'canopytag_todos',
    'List file and project TODOs. Use a ticket number or previous ID for exact lookup across live and archived work, or archive to browse history.',
    {
      ...filterParams,
      project: z.string().optional().describe('Only TODOs owned by this project ID'),
      file: z.string().optional().describe('Only TODOs owned by this exact path'),
      id: z.string().trim().min(1).optional().describe('Exact TODO ID. Returns every matching owner and full text.'),
      archive: z.boolean().optional().describe('List archived TODOs'),
      source_file: z.string().optional().describe('Find TODOs that originated in comments on this file'),
      source_comment_id: z.string().optional().describe('Find TODOs linked to this comment ID'),
      format: z.enum(['text', 'json']).optional(),
      priority: z.number().min(1).max(5).optional().describe('Max priority level (e.g. 2 = P1+P2)'),
      limit: z.number().int().positive().optional().describe('Max list results. Exact IDs return every match.'),
      all: z.boolean().optional().describe('Include done, deferred, and dismissed TODOs'),
    },
    async (params) => {
      try {
        const repoRoot = resolveRepoRoot();
        const canopyPath = resolveCanopyPath();
        if (params.id || params.archive || params.source_file || params.source_comment_id) {
          const result = withCanopyMetadataLock(canopyPath, () =>
            buildTodoHistory(readCanopy(canopyPath), readRepoArchive(canopyPath), {
              ...params, sourceFile: params.source_file, sourceComment: params.source_comment_id,
            }));
          return { content: [{ type: 'text' as const, text: result }] };
        }
        const canopy = readCanopy(canopyPath);
        const filters = buildFilters(params);
        return { content: [{ type: 'text' as const, text: buildTodos(canopy, filters, {
          priority: params.priority,
          limit: params.limit,
          all: params.all,
          repoRoot,
          project: params.project,
          file: params.file,
          format: params.format,
        }) }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  // 7. canopytag_health
  server.tool(
    'canopytag_health',
    'Find recorded holds, lifecycle warnings, risks and evidence gaps.',
    {
      ...filterParams,
      all: z.boolean().optional().describe('Include healthy files or show full assessment text'),
      assessment: z.boolean().optional().describe('Explicitly select the default evidence review'),
      ratings: z.boolean().optional().describe('Show legacy rating coverage and authority mismatches'),
    },
    async (params) => {
      try {
        const canopyPath = resolveCanopyPath();
        const canopy = readCanopy(canopyPath);
        const filters = buildFilters(params);
        const text = healthReport(canopy, filters, !!params.all, params);
        return { content: [{ type: 'text' as const, text }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  // 8. canopytag_tags
  server.tool(
    'canopytag_tags',
    'Browse the tag vocabulary or run soft tag hygiene checks. Top tags by usage, search by substring, warns about duplicates.',
    {
      search: z.string().optional().describe('Substring filter'),
      limit: z.number().optional().describe('Max results (default: 20)'),
      all: z.boolean().optional().describe('Show all tags'),
      health: z.boolean().optional().describe('Run tag hygiene report instead of the usage list'),
      max_file_tags: z.number().optional().describe('Health mode: warn when a file has at least this many tags (default: 7)'),
      max_feature_spread: z.number().optional().describe('Health mode: warn when a tag spans more than this many features (default: 4)'),
    },
    async (params) => {
      try {
        const canopyPath = resolveCanopyPath();
        const canopy = readCanopy(canopyPath);
        if (params.health) {
          const vocabulary = readTagVocabularyForCanopy(canopyPath);
          return {
            content: [{
              type: 'text' as const,
              text: buildTagHealth(canopy, vocabulary, {
                maxFileTags: params.max_file_tags,
                maxFeatureSpread: params.max_feature_spread,
              }),
            }],
          };
        }
        return { content: [{ type: 'text' as const, text: buildTags(canopy, params.search, params.limit, params.all) }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  // 9. canopytag_manifest
  server.tool(
    'canopytag_manifest',
    'Inspect recent agent activity in canopytag/agent_manifest.json. Shows direct agent writes plus any staged suggestions, and helps review them after the fact.',
    {
      file: z.string().optional().describe('Filter to a single file path'),
      project: z.string().optional().describe('Filter to a single project ID'),
      status: z.enum(['pending', 'agreed', 'fixed', 'rejected']).optional().describe('Filter by review status'),
      limit: z.number().optional().describe('Max results (default: pending entries up to 20)'),
      all: z.boolean().optional().describe('Include already-reviewed entries when status is not set'),
    },
    async (params) => {
      try {
        const manifestPath = resolveAgentManifestPath();
        const manifest = readAgentManifest(manifestPath);
        return {
          content: [{
            type: 'text' as const,
            text: buildAgentManifestReport(manifest, {
              file: params.file,
              project: params.project && projectResolver(readCanopy(resolveCanopyPath()))(params.project),
              status: params.status,
              limit: params.limit,
              all: params.all,
            }),
          }],
        };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  // 10. canopytag_fan_in
  server.tool(
    'canopytag_fan_in',
    'Who depends on this file? Reverse-walks the relation graph to find files whose relatedFiles point at the target. Use after changing a file to understand blast radius. Note: hops is hop count, not the same as canopytag_query depth levels.',
    {
      file: z.string().describe('File path to check'),
      hops: z.number().min(1).max(10).optional().describe('Hops to traverse (default: 1)'),
      min_closeness: z.number().min(1).max(5).optional().describe('Min closeness filter (default: 1)'),
      relation: z.string().optional().describe('Filter by relation type (e.g. implements, test-of)'),
    },
    async (params) => {
      try {
        const canopyPath = resolveCanopyPath();
        const canopy = readCanopy(canopyPath);
        const tree = walkGraph(canopy, params.file, 'in', params.hops ?? 1, {
          minCloseness: params.min_closeness,
          relation: params.relation as any,
        });
        if (tree.children.length === 0) {
          return { content: [{ type: 'text' as const, text: `No fan-in found for ${params.file} (no files in the canopy declare it as a related file)` }] };
        }
        trackFiles([params.file]);
        return { content: [{ type: 'text' as const, text: renderGraphTree(tree, 'in') }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  // 11. canopytag_fan_out
  server.tool(
    'canopytag_fan_out',
    'What does this file depend on? Walks the forward relation graph through relatedFiles. Use to understand dependencies and what shaped this file. Note: hops is hop count, not the same as canopytag_query depth levels.',
    {
      file: z.string().describe('File path to check'),
      hops: z.number().min(1).max(10).optional().describe('Hops to traverse (default: 2)'),
      min_closeness: z.number().min(1).max(5).optional().describe('Min closeness filter (default: 1)'),
      relation: z.string().optional().describe('Filter by relation type'),
    },
    async (params) => {
      try {
        const canopyPath = resolveCanopyPath();
        const canopy = readCanopy(canopyPath);
        const fc = canopy.files[params.file];
        if (!fc) {
          return { content: [{ type: 'text' as const, text: `${params.file} is not in the canopy. Add it with canopytag_annotate first.` }] };
        }
        const tree = walkGraph(canopy, params.file, 'out', params.hops ?? 2, {
          minCloseness: params.min_closeness,
          relation: params.relation as any,
        });
        if (tree.children.length === 0) {
          return { content: [{ type: 'text' as const, text: `No fan-out found for ${params.file} (file has no relatedFiles entries)` }] };
        }
        trackFiles([params.file]);
        return { content: [{ type: 'text' as const, text: renderGraphTree(tree, 'out') }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  // 12. canopytag_coverage
  server.tool(
    'canopytag_coverage',
    'Authored scope coverage plus neutral whole-repository inventory and orphan detection. Generated scope proposals remain provenance-bearing and never affect authored counts.',
    {
      kind: z.string().optional().describe('Filter by file kind: module, doc, test, config, asset, data'),
      detail: z.boolean().optional().describe('Show per-file field completeness'),
      scope: z.string().optional().describe('Authored scope set ID, such as production_candidate'),
    },
    async (params) => {
      try {
        const repoRoot = resolveRepoRoot();
        const canopyPath = resolveCanopyPath();
        const canopyDir = path.dirname(canopyPath);
        const canopy = readCanopy(canopyPath);
        const repoFiles = discoverRepoFiles(repoRoot, canopyDir);
        const proposal = readScopeMembershipProposalArtifact(
          resolveScopeMembershipProposalPath(canopyPath),
        );
        const { text } = buildCoverage(canopy, repoFiles, {
          kind: params.kind,
          detail: params.detail,
          scope: params.scope,
          pathKind: relativePath => resolveRepoPathKind(repoRoot, relativePath),
          proposalArtifacts: proposal ? [proposal] : [],
        });
        return { content: [{ type: 'text' as const, text }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  // 13. canopytag_doctor
  server.tool(
    'canopytag_doctor',
    'Run deterministic maintenance checks without rewriting semantic annotations.',
    {
      limit: z.number().int().min(1).max(500).optional().describe('Maximum findings returned (default: 50)'),
    },
    async (params) => {
      try {
        const repoRoot = resolveRepoRoot();
        const canopyPath = resolveCanopyPath();
        const report = buildDoctorFromRepo(repoRoot, canopyPath, params.limit);
        return { content: [{ type: 'text' as const, text: renderDoctorText(report) }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  // 14. canopytag_projects
  server.tool(
    'canopytag_projects',
    'List multi-file project contexts with computed ready, blocked, and claimed task counts. Completed projects are hidden by default.',
    {
      status: z.enum(['active', 'paused', 'done']).optional(),
      all: z.boolean().optional().describe('Include completed projects'),
      limit: z.number().int().min(1).max(500).optional(),
    },
    async (params) => {
      try {
        const repoRoot = resolveRepoRoot();
        const canopy = readCanopy(resolveCanopyPath());
        const claims = readActiveWork(resolveActiveWorkPath(repoRoot)).claims;
        return { content: [{ type: 'text' as const, text: buildProjects(canopy, params, claims) }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  // 15. canopytag_project
  server.tool(
    'canopytag_project',
    'Inspect one project packet: intent, tasks, computed readiness, dependencies, milestones, resources, receipts, files, and recent reviewed activity.',
    { project: z.string().describe('Project ID, exact name, or unique name substring') },
    async (params) => {
      try {
        const repoRoot = resolveRepoRoot();
        const canopy = readCanopy(resolveCanopyPath());
        const manifest = readAgentManifest(resolveAgentManifestPath());
        const claims = readActiveWork(resolveActiveWorkPath(repoRoot)).claims;
        return { content: [{ type: 'text' as const, text: buildProjectDetail(canopy, params.project, manifest, claims) }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );

  // 16. canopytag_status
  server.tool(
    'canopytag_status',
    'Roll projects up for a status update: each project\'s hand-written state line, then what landed since a date, what is in flight, what needs a human, and what is ready next by priority. Read-only. Pass a gh pr list JSON file to join pull requests through Tracks and Closes lines and receipts. With glance=true, returns one screen across all projects instead: needs you, running, landed, projects, and a record-health line (audit=true lists each gap).',
    {
      project: z.string().optional().describe('Project ID or name; omit for every active project'),
      since: z.string().optional().describe('Start of "landed": an ISO date or a span such as 7d or 2w (default 7d)'),
      pull_requests_file: z.union([z.string(), z.array(z.string())]).optional().describe(
        'Repo-relative JSON file(s) from gh pr list --json number,title,state,isDraft,url,body,mergedAt. '
        + 'Pass every open pull request (gh pr list --state open --limit 1000) plus those merged in the window '
        + '(--state merged --search "merged:>=YYYY-MM-DD" --limit 1000); gh lists only 30 by default, which misses old open ones.'),
      format: z.enum(['text', 'markdown', 'json']).optional(),
      limit: z.number().int().min(1).max(100).optional().describe('Items shown per list (default 10)'),
      all: z.boolean().optional().describe('Include paused and done projects'),
      glance: z.boolean().optional().describe('One screen across every project instead of per-project rollups'),
      audit: z.boolean().optional().describe('With glance, list each record gap'),
      ref: z.string().optional().describe('With glance, read canopy.json as committed at this Git ref (such as origin/main) instead of the working copy'),
      claims_file: z.string().optional().describe(
        'With glance, a JSONL claim log from another coordination tool (default: CANOPYTAG_CLAIMS_JSONL or settings glance.claims)'),
    },
    async (params) => {
      try {
        const repoRoot = resolveRepoRoot();
        const now = new Date();
        if (!params.glance && params.ref) throw new Error('ref goes with glance.');
        if (params.glance) {
          if (params.project) throw new Error('glance covers every project; omit project.');
          const glance = glanceForRepo(repoRoot, {
            since: params.since, prs: params.pull_requests_file, claims: params.claims_file && path.resolve(repoRoot, params.claims_file),
            ref: params.ref, all: params.all, audit: params.audit, now,
          });
          const text = params.format === 'json' ? JSON.stringify(glance, null, 2) : glance.lines.join('\n');
          return { content: [{ type: 'text' as const, text }] };
        }
        const reports = buildStatusReports(readCanopy(resolveCanopyPath()), {
          project: params.project,
          all: params.all,
          since: parseSince(params.since ?? '7d', now),
          now,
          claims: readActiveWork(resolveActiveWorkPath(repoRoot)).claims,
          pullRequests: params.pull_requests_file ? loadPullRequests(params.pull_requests_file, repoRoot) : undefined,
        });
        return { content: [{ type: 'text' as const, text: renderStatus(reports, params.format, params.limit) }] };
      } catch (e: any) {
        return { content: [{ type: 'text' as const, text: e.message }], isError: true };
      }
    }
  );
}
