import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { listLiveComments, promoteLiveComment, submitLiveComment } from '../../backend/lib/comment-inbox.js';
import { COMMENT_TYPES } from '../../cli/comments.js';
import { resolveRepoRoot } from '../../cli/shared.js';
import { camelToSnake } from '../../shared/case-transform.js';
import type { Confidence } from '../../shared/types.js';
import { resolveAgentAuthor } from './writes.js';

function respond(operation: () => object) {
  try {
    const structuredContent = { ...camelToSnake(operation()) };
    return { structuredContent, content: [{ type: 'text' as const, text: JSON.stringify(structuredContent, null, 2) }] };
  } catch (error) {
    return {
      isError: true,
      content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }],
    };
  }
}

export function registerCommentInboxTools(server: McpServer): void {
  server.tool(
    'canopytag_submit_live_comment',
    'Submit an attributed, source-anchored comment to the local inbox shared by linked Git worktrees. The comment stays in the inbox until explicitly promoted.',
    {
      file: z.string().trim().min(1).describe('Repository-relative path to an existing source file'),
      text: z.string().trim().min(1).describe('Comment text'),
      agent_name: z.string().trim().min(1).describe('Your model identity, e.g. Claude Opus 5.5'),
      agent_session: z.string().optional().describe('Optional session/run identifier for attribution'),
      type: z.enum(COMMENT_TYPES).optional().describe('Comment type'),
      confidence: z.number().int().min(1).max(5).optional().describe('Confidence level 1–5'),
      operation_id: z.string().trim().min(1).optional().describe('Caller-generated key to retry the same submission safely'),
    },
    async params => respond(() => submitLiveComment(resolveRepoRoot(), {
      path: params.file, text: params.text, author: resolveAgentAuthor(params), type: params.type,
      confidence: params.confidence as Confidence | undefined, operationId: params.operation_id,
    })),
  );

  server.tool(
    'canopytag_comment_inbox',
    'List live comment submissions and their source applicability in the selected checkout.',
    {
      file: z.string().trim().min(1).optional().describe('Exact repository-relative source path'),
      limit: z.number().int().min(1).max(100).optional().describe('Maximum comments'),
    },
    async params => respond(() => ({ comments: listLiveComments(resolveRepoRoot(), { path: params.file, limit: params.limit }) })),
  );

  server.tool(
    'canopytag_promote_live_comment',
    'Promote a reviewed live comment into the tracked file-card comments in the selected checkout. Use when authorized to update tracked metadata.',
    { artifact_id: z.string().trim().min(1).describe('Artifact ID from the live inbox') },
    async params => respond(() => promoteLiveComment(resolveRepoRoot(), params.artifact_id)),
  );
}
