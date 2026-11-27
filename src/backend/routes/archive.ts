import type { FastifyInstance } from 'fastify';
import { loadCanopyForWeb, readArchive, reserveCommentId, withCanopyMetadataLock, writeArchive, writeCanopyAndSidecar } from '../lib/canopy';
import { archiveTodo, commentFollowUps, listArchivedTodos, restoreTodo, todoRestoreSchema } from '../lib/todos';

export async function archiveRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { id?: string; file?: string; project?: string; limit?: string; offset?: string } }>('/api/archive/todos', (request) => {
    const limit = Math.min(100, Math.max(1, Number.parseInt(request.query.limit ?? '', 10) || 50));
    const offset = Math.max(0, Number.parseInt(request.query.offset ?? '', 10) || 0);
    const todos = listArchivedTodos(readArchive(app.serverState.archivePath), request.query);
    return { entries: todos.slice(offset, offset + limit), total: todos.length };
  });

  app.get<{ Querystring: { file: string } }>('/api/comment/follow-ups', (request, reply) => {
    if (!request.query.file) return reply.status(400).send({ error: 'Missing file.' });
    const { canopyPath, archivePath } = app.serverState;
    return withCanopyMetadataLock(canopyPath, () =>
      commentFollowUps(loadCanopyForWeb(canopyPath), readArchive(archivePath), request.query.file));
  });

  app.post<{ Body: { path?: string; project?: string; kind: 'todo' | 'comment'; itemId: string } }>(
    '/api/archive', { config: { metadataWrite: true } }, (request, reply) => {
      const { canopy, canopyPath, archivePath } = app.serverState;
      const { path, project, kind, itemId } = request.body ?? {};
      const archive = readArchive(archivePath);
      if (kind === 'todo') {
        const parsed = todoRestoreSchema.safeParse({ id: itemId, file: path, project });
        if (!parsed.success) return reply.status(400).send({ error: parsed.error.message });
        archiveTodo(canopy, archive, parsed.data);
      } else if (kind === 'comment' && path) {
        const comments = canopy.files[path]?.comments ?? [];
        const matches = comments.filter(comment => comment.id === itemId);
        if (matches.length !== 1) return { ok: false };
        const [item] = matches;
        reserveCommentId(canopy, item.id);
        comments.splice(comments.indexOf(item), 1);
        archive.items.push({ archivedAt: new Date().toISOString(), filePath: path, kind, item });
      } else {
        return reply.status(400).send({ error: 'Missing archive item kind or owner.' });
      }
      writeCanopyAndSidecar(canopyPath, canopy, () => writeArchive(archivePath, archive));
      return { ok: true };
    },
  );

  app.post<{ Body: unknown }>('/api/archive/todos/restore', { config: { metadataWrite: true } }, (request, reply) => {
    const parsed = todoRestoreSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.message });
    const { canopy, canopyPath, archivePath } = app.serverState;
    const archive = readArchive(archivePath);
    const { todo } = restoreTodo(canopy, archive, parsed.data);
    writeCanopyAndSidecar(canopyPath, canopy, () => writeArchive(archivePath, archive));
    return todo;
  });
}
