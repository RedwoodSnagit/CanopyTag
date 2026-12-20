import { useWorkspace } from '../stores/workspace';
import type { ViewMode } from '../../shared/types';

export const modes: { value: ViewMode; label: string }[] = [
    { value: 'explorer', label: 'Explorer' },
    { value: 'table', label: 'Table' },
    { value: 'projects', label: 'Projects' },
    { value: 'graph', label: 'Graph' },
    { value: 'analytics', label: 'Analytics' },
];

export function ViewToggle({ dashboard = false }: { dashboard?: boolean }) {
  const { viewMode, setViewMode } = useWorkspace();

  return (
    <nav aria-label="Workspace" className="order-last flex w-full min-w-0 flex-wrap rounded border border-border sm:order-none sm:w-auto">
      {(dashboard ? [...modes, { value: 'overview' as const, label: 'Overview' }] : modes).map(({ value, label }) => (
        <button
          key={value}
          onClick={() => setViewMode(value)}
          aria-current={viewMode === value ? 'true' : undefined}
          className={`grow whitespace-nowrap px-1 py-2 text-xs font-semibold transition-colors sm:px-3
            ${viewMode === value
              ? 'bg-accent text-on-accent'
              : 'bg-surface text-text-muted hover:bg-surface-hover hover:text-text-secondary'
            }`}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}
