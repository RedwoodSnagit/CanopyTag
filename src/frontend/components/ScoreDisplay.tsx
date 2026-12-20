import { useState } from 'react';
import type { Author, MergedFileRecord, AuthorityLevel, FreshnessStatus } from '../../shared/types';
import { checkFreshness, normalizeAuthor } from '../../shared/types';
import { api } from '../lib/api';
import { AUTHORITY_HELP_TEXT, AUTHORITY_LEVELS } from '../lib/authority';
import { useWorkspace } from '../stores/workspace';
import { useSettings } from '../stores/settings';

interface Props {
  file: MergedFileRecord;
}

type ScoreKey = 'validity' | 'clarity' | 'completeness' | 'stability';

const DIMENSIONS: { key: ScoreKey; label: string; description: string }[] = [
  { key: 'validity', label: 'Validity', description: 'Does this match reality? (code, tests, evidence)' },
  { key: 'clarity', label: 'Clarity', description: 'Can humans and agents parse the intent?' },
  { key: 'completeness', label: 'Completeness', description: 'How much work is done vs needed?' },
  { key: 'stability', label: 'Stability', description: 'How settled is the design?' },
];

const SCORE_LEVEL_DESCRIPTIONS: Record<ScoreKey, Record<number, string>> = {
  validity: {
    1: 'Likely wrong, stale, or unsupported by evidence.',
    2: 'Questionable; needs verification against code, tests, or reality.',
    3: 'Mostly matches reality, with known caveats.',
    4: 'Verified for normal cases and safe to rely on.',
    5: 'Strongly evidenced and aligned with code, tests, and docs.',
  },
  clarity: {
    1: 'Hard to understand without outside explanation.',
    2: 'Understandable only with guessing or local context.',
    3: 'Understandable with some context.',
    4: 'Clear to humans and agents.',
    5: 'Crystal clear; very low ambiguity.',
  },
  completeness: {
    1: 'Seed or stub only.',
    2: 'Partial; important gaps remain.',
    3: 'Usable core with known gaps.',
    4: 'Mostly complete for the current scope.',
    5: 'Complete for the current scope.',
  },
  stability: {
    1: 'Volatile or experimental.',
    2: 'Likely to change soon.',
    3: 'Settled enough for now.',
    4: 'Stable; changes should be deliberate.',
    5: 'Very stable; rare changes expected.',
  },
};

export function scoreButtonTitle(key: ScoreKey, label: string, value: number): string {
  return `${label} ${value}/5: ${SCORE_LEVEL_DESCRIPTIONS[key][value]}`;
}

export function InfoTip({ text }: { text: string }) {
  return (
    <span className="group relative inline-flex">
      <button
        type="button"
        className="inline-flex h-4 w-4 items-center justify-center rounded-full
          border border-border text-[10px] text-text-muted transition-colors
          hover:border-accent hover:text-text-primary focus:border-accent
          focus:text-text-primary focus:outline-none"
        title={text}
        aria-label={`Info: ${text}`}
      >
        i
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute right-0 top-5 z-30 hidden w-64 rounded-lg
          border border-border bg-canvas p-2 text-left text-xs leading-5 text-text-secondary
          shadow-xl group-hover:block group-focus-within:block"
      >
        {text}
      </span>
    </span>
  );
}

function ScoreRow({
  scoreKey,
  label,
  description,
  value,
  onSet,
  disabled,
}: {
  scoreKey: ScoreKey;
  label: string;
  description: string;
  value: number | undefined;
  onSet: (v: number) => void;
  disabled: boolean;
}) {
  const current = value ?? 0;
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span className="flex min-w-0 items-center gap-1 text-text-secondary">
        {label}
        <InfoTip text={description} />
      </span>
      <div className="flex shrink-0 items-center gap-1" role="group" aria-label={label}>
        {[1, 2, 3, 4, 5].map(v => (
          <button
            key={v}
            onClick={() => onSet(v === current ? 0 : v)}
            disabled={disabled}
            aria-pressed={v === current}
            className={`h-7 min-w-6 rounded border px-1 text-xs font-semibold transition-colors disabled:opacity-50 ${
              v === current
                ? 'border-accent bg-accent text-on-accent'
                : 'border-border bg-surface text-text-secondary hover:border-accent'
            }`}
            title={scoreButtonTitle(scoreKey, label, v)}
            aria-label={scoreButtonTitle(scoreKey, label, v)}
          >{v}</button>
        ))}
      </div>
    </div>
  );
}

function AuthorityRow({
  value,
  onSet,
  disabled,
}: {
  value: AuthorityLevel | undefined;
  onSet: (v: AuthorityLevel | null) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-2 text-sm">
      <div className="flex items-center gap-1 font-semibold text-text-primary">
        Source authority
        <InfoTip text={AUTHORITY_HELP_TEXT} />
      </div>
      <select aria-label="Source authority" value={value ?? ''} disabled={disabled}
        className="w-full rounded border border-border bg-surface px-2 py-1.5 text-text-primary disabled:opacity-50"
        onChange={event => onSet(event.target.value ? event.target.value as AuthorityLevel : null)}>
        <option value="">Unset</option>
        {AUTHORITY_LEVELS.map(level =>
          <option key={level.value} value={level.value} title={level.description}>{level.canonicalLabel}</option>)}
      </select>
    </div>
  );
}

function formatRelativeDate(iso: string): string {
  const now = Date.now();
  const then = new Date(iso).getTime();
  const days = Math.floor((now - then) / (1000 * 60 * 60 * 24));
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

function authorLabel(author?: Author): string | null {
  if (!author) return null;
  const signature = normalizeAuthor(author);
  return signature.name ?? signature.role;
}

function freshnessTone(status: FreshnessStatus): string {
  switch (status) {
    case 'review-drift':
      return 'border-[var(--color-status-warning-border)] bg-[var(--color-status-warning-bg)] text-[var(--color-status-warning-text)]';
    case 'fresh':
      return 'border-[var(--color-status-success-border)] bg-[var(--color-status-success-bg)] text-[var(--color-status-success-text)]';
    default:
      return 'border-border bg-surface text-text-muted';
  }
}

function freshnessLabel(status: FreshnessStatus): string {
  switch (status) {
    case 'review-drift':
      return 'Review Drift';
    case 'fresh':
      return 'Fresh';
    default:
      return 'Unknown';
  }
}

export function AuthorityBar({ file }: Props) {
  const refreshSelectedFile = useWorkspace(s => s.refreshSelectedFile);

  const handleAuthority = async (value: AuthorityLevel | null) => {
    await api.updateFileMeta(file.path, { authorityLevel: value });
    await refreshSelectedFile();
  };

  return (
    <AuthorityRow value={file.authorityLevel} onSet={handleAuthority} />
  );
}

export function FileDates({ file }: Props) {
  const index = useWorkspace(s => s.index);
  const refreshSelectedFile = useWorkspace(s => s.refreshSelectedFile);
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState<{ path: string; message: string }>();

  const handleReview = async () => {
    setReviewing(true);
    setReviewError(undefined);
    try {
      await api.updateFileMeta(file.path, { reviewAnnotations: true });
      await refreshSelectedFile();
    } catch (error) {
      setReviewError({
        path: file.path,
        message: error instanceof Error ? error.message : 'Unable to record annotation review.',
      });
    } finally {
      setReviewing(false);
    }
  };

  const relatedModifiedDates = file.relatedFiles
    .filter(relation => (relation.closeness ?? 3) >= 4)
    .map(relation => index.find(candidate => candidate.path === relation.path)?.lastModified)
    .filter((value): value is string => typeof value === 'string' && value.length > 0);
  const freshness = checkFreshness({
    lastModified: file.lastModified,
    lastReviewed: file.lastReviewed,
    relatedModifiedDates,
  });
  const reviewer = authorLabel(file.lastReviewedBy);

  return (
    <div className="flex flex-col items-start gap-1 text-sm text-text-secondary sm:items-end">
      {freshness && (
        <span
          className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] uppercase tracking-wide ${freshnessTone(freshness)}`}
          title={freshness === 'review-drift'
            ? 'This file or closely related files changed after the last review.'
            : freshness === 'fresh'
              ? 'No review drift detected since the last review.'
              : 'Freshness cannot be verified because a review date or Git modification evidence is unavailable.'}
        >
          {freshnessLabel(freshness)}
        </span>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {file.lastModified && (
          <span title="Last git commit date">
            Modified {formatRelativeDate(file.lastModified)}
          </span>
        )}
        {file.lastReviewed && (
          <span
            className={freshness === 'review-drift' ? 'text-[var(--color-status-warning-text)]' : ''}
            title={reviewer ? `When annotations were last reviewed by ${reviewer}` : 'When annotations were last reviewed'}
          >
            Annotations reviewed {formatRelativeDate(file.lastReviewed)}{reviewer ? ` by ${reviewer}` : ''}
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={handleReview}
        disabled={reviewing}
        className="rounded border border-border px-2 py-1 text-xs text-text-secondary hover:border-accent disabled:opacity-50"
        title="Confirm that the annotations describe this file accurately. Implementation requires separate verification."
      >
        {reviewing ? 'Recording review…' : 'Mark annotations reviewed'}
      </button>
      {reviewError?.path === file.path && <span role="alert" className="max-w-xs text-xs text-warning">{reviewError.message}</span>}
    </div>
  );
}

export function ScoreDisplay({ file }: Props) {
  const showRatings = useSettings(s => s.showRatings);
  const refreshSelectedFile = useWorkspace(s => s.refreshSelectedFile);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const save = async (changes: Parameters<typeof api.updateFileMeta>[1]) => {
    setSaving(true);
    setError(undefined);
    try {
      await api.updateFileMeta(file.path, changes);
      await refreshSelectedFile();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-3 rounded border border-border p-3">
      <AuthorityRow value={file.authorityLevel} onSet={authorityLevel => { void save({ authorityLevel }); }} disabled={saving} />
      {showRatings && <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <h3 className="text-sm font-semibold text-text-primary">Quality ratings</h3>
        <button
          type="button"
          disabled={saving || !DIMENSIONS.some(d => file[d.key] != null)}
          aria-pressed={file.scoresReviewed === true}
          onClick={() => { void save({ scoresReviewed: !file.scoresReviewed }); }}
          className={`text-xs px-2 py-1 rounded transition-colors ${
            file.scoresReviewed
              ? 'bg-accent text-on-accent border border-accent'
              : 'bg-surface text-text-muted border border-border hover:border-accent'
          }`}
          title={file.scoresReviewed ? 'Scores reviewed by human' : 'Scores not yet reviewed — click to mark as reviewed'}
        >
          {file.scoresReviewed ? 'Ratings reviewed' : 'Mark ratings reviewed'}
        </button>
      </div>
      <div className="space-y-2">
        {DIMENSIONS.map(d => (
          <ScoreRow
            key={d.key}
            scoreKey={d.key}
            label={d.label}
            description={d.description}
            value={file[d.key]}
            disabled={saving}
            onSet={value => { void save({ [d.key]: value || null, scoresReviewed: false }); }}
          />
        ))}
      </div>
      </>}
      {error && <p role="alert" className="text-xs text-error">{error}</p>}
    </section>
  );
}
