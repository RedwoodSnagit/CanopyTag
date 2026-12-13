import type { FastifyInstance } from 'fastify';
import {
  listActivity,
  readAgentManifest,
  resolveAgentManifestPath,
  reviewAgentManifestEntry,
  getStagedSuggestionPreview,
} from '../lib/agent-manifest.js';
import type { AgentReviewAction } from '../../shared/types.js';

export async function manifestRoutes(app: FastifyInstance) {
  async function listEntries() {
    const manifestPath = resolveAgentManifestPath(app.serverState.repoRoot);
    return readAgentManifest(manifestPath).entries;
  }

  app.get('/api/manifest', listEntries);
  app.get('/api/activity', async () => {
    const { canopyPath, repoRoot } = app.serverState;
    return listActivity(canopyPath, resolveAgentManifestPath(repoRoot));
  });
  app.get<{ Querystring: { id?: string } }>('/api/activity/preview', (request, reply) => {
    if (!request.query.id) return reply.status(400).send({ error: 'Missing Activity ID.' });
    const { canopyPath, repoRoot } = app.serverState;
    return getStagedSuggestionPreview(canopyPath, resolveAgentManifestPath(repoRoot), request.query.id);
  });

  function reviewEntry(action: AgentReviewAction, id: string, note?: string, token?: string) {
    const manifestPath = resolveAgentManifestPath(app.serverState.repoRoot);
    return reviewAgentManifestEntry(app.serverState.canopyPath, manifestPath, {
      id,
      action,
      note,
      token,
      reviewer: app.serverState.profile.currentAuthor,
    });
  }

  for (const route of ['/api/manifest/review', '/api/activity/review']) {
    app.post<{ Body: { id: string; action: AgentReviewAction; note?: string; token?: string } }>(route, (request, reply) => {
      const { id, action, note, token } = request.body ?? {};
      if (!id || !action) return reply.status(400).send({ error: 'Missing required fields: id, action' });
      return reviewEntry(action, id, note, token);
    });
  }
}
