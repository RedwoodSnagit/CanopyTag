import { useEffect, useId, useRef, useState } from 'react';
import { useWorkspace } from '../stores/workspace';

export const DEMO_ORIENTATION_SKIP_LAUNCH_STORAGE_KEY = 'canopytag.demoOrientation.skipLaunch.v1';
export const DEMO_ORIENTATION_STORAGE_KEY = DEMO_ORIENTATION_SKIP_LAUNCH_STORAGE_KEY;

export const DEMO_ORIENTATION_STEPS = [
  {
    label: 'Draft',
    path: 'docs/api-guide.md',
    text: 'The proposed API leaves confidence scores open for discussion.',
  },
  {
    label: 'Standard',
    path: 'docs/architecture.md',
    text: 'The current importer checks for a species name and a positive count.',
  },
] as const;

function getBrowserStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function shouldSkipDemoOrientationLaunch(storage = getBrowserStorage()): boolean {
  try {
    return storage?.getItem(DEMO_ORIENTATION_SKIP_LAUNCH_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function hasDismissedDemoOrientation(storage = getBrowserStorage()): boolean {
  return shouldSkipDemoOrientationLaunch(storage);
}

export function persistDemoOrientationSkipLaunch(skipLaunch: boolean, storage = getBrowserStorage()) {
  try {
    if (skipLaunch) {
      storage?.setItem(DEMO_ORIENTATION_SKIP_LAUNCH_STORAGE_KEY, 'true');
      return;
    }
    storage?.removeItem(DEMO_ORIENTATION_SKIP_LAUNCH_STORAGE_KEY);
  } catch {
    // This preference is a convenience only; blocked storage should not break the demo.
  }
}

export function DemoOrientationPanel({
  titleId,
  skipLaunch,
  onDismiss,
  onOpenFile,
  onSkipLaunchChange,
}: {
  titleId: string;
  skipLaunch: boolean;
  onDismiss: () => void;
  onOpenFile: (path: string) => void;
  onSkipLaunchChange: (skipLaunch: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-xl border border-border bg-surface p-0 text-text-primary shadow-2xl backdrop:bg-black/60"
      onCancel={event => { event.preventDefault(); onDismiss(); }}
      onClick={event => { if (event.target === event.currentTarget) onDismiss(); }}
    >
      <div className="p-4 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-text-muted">
              Forest demo
            </p>
            <h2 id={titleId} className="text-lg font-semibold sm:text-xl">
              Does every observation need a confidence score?
            </h2>
          </div>
          <button
            onClick={onDismiss}
            className="rounded border border-border px-2 py-1 text-xs text-text-muted transition-colors hover:border-accent hover:text-text-primary"
            aria-label="Dismiss demo guide"
          >
            Close
          </button>
        </div>

        <p className="mt-3 text-sm leading-6 text-text-secondary">
          Two files mention species imports. Open either one in Explorer, then use{' '}
          <strong>Demo Guide</strong> to compare the other.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {DEMO_ORIENTATION_STEPS.map(step => (
            <button key={step.path} type="button" onClick={() => onOpenFile(step.path)}
              className="flex flex-col gap-1 rounded-lg border border-border bg-canvas p-3 text-left hover:border-accent hover:bg-surface-hover">
              <span className="flex w-full items-center justify-between font-semibold">
                {step.label} <span aria-hidden="true">→</span>
              </span>
              <span className="font-mono text-xs text-text-secondary">{step.path}</span>
              <span className="mt-1 text-sm text-text-secondary">{step.text}</span>
            </button>
          ))}
        </div>

        <p className="mt-4 text-sm leading-6 text-text-secondary">
          Follow <strong>Related Files</strong> to the code or use <strong>Graph</strong> to see
          the connections. Edits here change the bundled sample on this computer.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-xs text-text-muted">
            <input
              type="checkbox"
              checked={skipLaunch}
              onChange={event => onSkipLaunchChange(event.target.checked)}
              className="h-3.5 w-3.5 rounded border-border accent-[var(--color-accent)]"
            />
            <span>Skip this guide next time</span>
          </label>
          <button
            onClick={onDismiss}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-on-accent transition-colors hover:bg-accent-hover"
          >
            Explore the demo
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function DemoOrientation({ isDemo }: { isDemo: boolean }) {
  const titleId = useId();
  const [skipLaunch, setSkipLaunch] = useState(() => shouldSkipDemoOrientationLaunch());
  const [open, setOpen] = useState(() => isDemo && !shouldSkipDemoOrientationLaunch());

  const dismiss = () => {
    persistDemoOrientationSkipLaunch(skipLaunch);
    setOpen(false);
  };

  useEffect(() => {
    if (!isDemo) {
      setOpen(false);
      return;
    }

    const shouldSkipLaunch = shouldSkipDemoOrientationLaunch();
    setSkipLaunch(shouldSkipLaunch);
    if (!shouldSkipLaunch) {
      setOpen(true);
    }
  }, [isDemo]);

  if (!isDemo) return null;

  return (
    <>
      <button
        onClick={() => {
          setSkipLaunch(shouldSkipDemoOrientationLaunch());
          setOpen(true);
        }}
        className="inline-flex items-center gap-1.5 rounded border border-border bg-surface px-2 py-1 text-xs text-text-secondary transition-colors hover:border-accent hover:text-text-primary"
        aria-label="Open demo guide"
        aria-haspopup="dialog"
        title="Open demo guide"
      >
        <span
          className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-border text-[10px]"
          aria-hidden="true"
        >
          ?
        </span>
        <span>Demo Guide</span>
      </button>

      {open && (
        <DemoOrientationPanel
          titleId={titleId}
          skipLaunch={skipLaunch}
          onDismiss={dismiss}
          onOpenFile={path => {
            dismiss();
            const workspace = useWorkspace.getState();
            workspace.setViewMode('explorer');
            workspace.setSearchQuery('');
            void workspace.selectFile(path);
          }}
          onSkipLaunchChange={setSkipLaunch}
        />
      )}
    </>
  );
}
