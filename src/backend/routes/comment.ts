import type { FastifyInstance } from 'fastify';
import { readArchive, reserveCommentId, saveCanopyWithArchiveSweep } from '../lib/canopy';
import { createRecordId } from '../lib/record-id';
import { commentFollowUps } from '../lib/todos';
import type { Comment, Author, CommentType, Confidence } from '../../shared/types';

export async function commentRoutes(app: FastifyInstance) {
  // POST /api/comment
  app.post<{
    Body: { path: string; text: string; author?: Author; type?: CommentType; confidence?: Confidence };
  }>('/api/comment', { config: { metadataWrite: true } }, (request, reply) => {
    const { body } = request;
    if (!body.path || !body.text) {
      return reply.status(400).send({ error: 'Missing required fields: path, text' });
    }

    const { canopy, canopyPath, archivePath, settings } = app.serverState;
    const archive = readArchive(archivePath);

    if (!canopy.files[body.path]) {
      canopy.files[body.path] = {};
    }
    if (!canopy.files[body.path].comments) {
      canopy.files[body.path].comments = [];
    }

    const comment: Comment = {
      id: createRecordId('RC'),
      text: body.text.trim(),
      author: body.author ?? app.serverState.profile.currentAuthor,
      createdAt: new Date().toISOString(),
      ...(body.type && { type: body.type }),
      ...(body.confidence != null && { confidence: body.confidence }),
    };

    canopy.files[body.path].comments!.push(comment);
    saveCanopyWithArchiveSweep(canopyPath, canopy, archivePath, archive, settings.archiveRetention);

    return comment;
  });

  // DELETE /api/comment
  app.delete<{ Body: { path: string; commentId: string } }>('/api/comment', { config: { metadataWrite: true } }, (req, reply) => {
    const { canopy, canopyPath, archivePath, settings } = app.serverState;
    const { path: filePath, commentId } = req.body;
    const file = canopy.files[filePath];
    if (!file?.comments) return { ok: false };
    const idx = file.comments.findIndex(c => c.id === commentId);
    if (idx < 0) return { ok: false };
    const archive = readArchive(archivePath);
    if (commentFollowUps(canopy, archive, filePath).some(row => row.item.sourceComment?.commentId === commentId)) {
      return reply.status(409).send({ error: 'Archive linked comments to preserve their follow-ups.' });
    }
    reserveCommentId(canopy, commentId);
    file.comments.splice(idx, 1);
    saveCanopyWithArchiveSweep(canopyPath, canopy, archivePath, archive, settings.archiveRetention);

    return { ok: true };
  });
}
