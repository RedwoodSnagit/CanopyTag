import { useWorkspace } from '../stores/workspace';
import type { ViewMode } from '../../shared/types';

export function ViewToggle() {
  const { viewMode, setViewMode } = useWorkspace();

  const modes: { value: ViewMode; label: string }[] = [
    { value: 'explorer', label: 'Explorer' },
    { value: 'table', label: 'Table' },
    { value: 'projects', label: 'Projects' },
    { value: 'graph', label: 'Graph' },
    { value: 'analytics', label: 'Analytics' },
  ];

  return (
    <nav aria-label="Workspace" className="flex min-w-0 flex-1 overflow-x-auto rounded border border-border lg:flex-none">
      {modes.map(({ value, label }) => (
        <button
          key={value}
          onClick={() => setViewMode(value)}
          aria-current={viewMode === value ? 'true' : undefined}
          className={`shrink-0 whitespace-nowrap px-2 py-2 text-xs font-semibold transition-colors sm:px-3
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
