import { useEffect, useState } from 'react';
import type { ArchivedTodo } from '../../shared/types';
import { api } from '../lib/api';

const PAGE_SIZE = 25;
const control = 'rounded border border-border bg-surface px-2 py-1 text-xs text-text-primary hover:border-accent disabled:opacity-50';

export function TodoArchive({ onRestored }: { onRestored: () => Promise<unknown> }) {
  const [id, setId] = useState('');
  const [page, setPage] = useState(0);
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ entries: ArchivedTodo[]; total: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    setResult(undefined);
    void api.fetchArchivedTodos({ ...(id.trim() && { id: id.trim() }), limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) })
      .then(result => { if (!cancelled) setResult(result); })
      .catch(error => { if (!cancelled) setError(error.message); });
    return () => { cancelled = true; };
  }, [id, page, version]);

  const reopen = async (entry: ArchivedTodo) => {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      await api.restoreTodo(entry.item.id, { file: entry.filePath, project: entry.projectId, archived_at: entry.archivedAt });
      setNotice(`Reopened ${entry.item.id}.`);
      setVersion(value => value + 1);
      if (page && result?.entries.length === 1) setPage(value => value - 1);
      await onRestored();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 overflow-y-auto" aria-label="Archived TODOs">
      <label className="flex items-center gap-2 text-xs text-text-secondary">
        TODO ID
        <input className={control} value={id} placeholder="RT-001" onChange={event => {
          setId(event.target.value); setPage(0); setError(undefined); setNotice(undefined);
        }} />
      </label>
      {notice && <p role="status" className="text-xs text-success">{notice}</p>}
      {error && <p role="alert" className="text-xs text-error">{error}</p>}
      {!result && !error && <p className="text-xs text-text-muted">Loading archived TODOs…</p>}
      {result && result.total === 0 && <p className="text-sm text-text-muted">No archived TODOs match.</p>}
      {!!result?.entries.length && (
        <ul className="divide-y divide-border rounded border border-border">
          {result.entries.map((entry, index) => (
            <li key={`${entry.filePath ?? entry.projectId}-${entry.item.id}-${entry.archivedAt}-${index}`}
              className="flex items-start justify-between gap-3 p-3">
              <div className="min-w-0 space-y-1">
                <p className="break-all font-mono text-xs text-text-muted">{entry.item.id} · {entry.filePath ?? entry.projectId}</p>
                <p className="whitespace-pre-wrap break-words text-sm text-text-primary">{entry.item.text}</p>
                <p className="text-xs text-text-muted">{entry.item.status} · Archived {entry.archivedAt.slice(0, 10)}</p>
              </div>
              <button type="button" className={control} disabled={busy} onClick={() => { void reopen(entry); }}>
                Reopen <span className="sr-only">{entry.item.id}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {result && result.total > PAGE_SIZE && <div className="flex items-center gap-2">
        <button type="button" className={control} disabled={page === 0 || busy} onClick={() => setPage(value => value - 1)}>Previous</button>
        <span className="text-xs text-text-muted">{page + 1} of {Math.ceil(result.total / PAGE_SIZE)}</span>
        <button type="button" className={control} disabled={(page + 1) * PAGE_SIZE >= result.total || busy}
          onClick={() => setPage(value => value + 1)}>Next</button>
      </div>}
    </section>
  );
}
