import { namesTodo } from '../../shared/todo-ids';
import type { FastifyInstance } from 'fastify';
import type { Author } from '../../shared/types';
import { readArchive, reserveTodoId, saveCanopyWithArchiveSweep, writeCanopy } from '../lib/canopy';
import { createTodo, TodoError, todoCreateSchema, todoUpdateSchema, updateTodo } from '../lib/todos';

export async function todoRoutes(app: FastifyInstance) {
  app.post<{
    Body: Record<string, unknown> & { path?: string; createdBy?: Author; sourceComment?: { file: string; id: string; createdAt?: string } };
  }>('/api/todo', { config: { metadataWrite: true } }, (request, reply) => {
    const { path, createdBy, expectedStatus, sourceComment, ...fields } = request.body ?? {};
    const input = {
      ...fields, file: path ?? fields.file, expected_status: expectedStatus,
      source_comment: sourceComment && { file: sourceComment.file, id: sourceComment.id, created_at: sourceComment.createdAt },
    };
    const { canopy, canopyPath, archivePath, settings, profile } = app.serverState;
    if (fields.id !== undefined) {
      const parsed = todoUpdateSchema.safeParse(input);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.message });
      const { todo, fields: changed } = updateTodo(canopy, parsed.data, profile.currentAuthor);
      if (changed.length) {
        const archive = readArchive(archivePath);
        saveCanopyWithArchiveSweep(canopyPath, canopy, archivePath, archive, settings.archiveRetention);
      }
      return todo;
    }

    const parsed = todoCreateSchema.safeParse(input);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.message });
    const archive = readArchive(archivePath);
    const { todo } = createTodo(canopy, archive, parsed.data, createdBy ?? profile.currentAuthor, canopyPath);
    saveCanopyWithArchiveSweep(canopyPath, canopy, archivePath, archive, settings.archiveRetention);
    return todo;
  });

  app.delete<{
    Body: { path: string; todoId: string };
  }>('/api/todo', { config: { metadataWrite: true } }, (request, reply) => {
    const { path, todoId } = request.body ?? {};
    if (!path || !todoId) return reply.status(400).send({ error: 'Missing required fields: path, todoId' });
    const { canopy, canopyPath } = app.serverState;
    const file = canopy.files[path];
    if (file?.locked) throw new TodoError(`File is locked: ${path}.`, 409);
    const matches = (file?.todos ?? []).filter(todo => namesTodo(todo, todoId));
    if (matches.length !== 1) {
      throw new TodoError(`TODO ${todoId} is missing or ambiguous in ${path}.`, matches.length ? 409 : 404);
    }
    const [todo] = matches;
    if (todo.sourceComment) throw new TodoError('Archive linked TODOs to preserve the finding and its follow-up.', 409);
    reserveTodoId(canopy, todo.id);
    file.todos!.splice(file.todos!.indexOf(todo), 1);
    writeCanopy(canopyPath, canopy);
    return { success: true };
  });
}
