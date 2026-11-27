import { FileTree } from './components/FileTree';
import { FileDetail } from './components/FileDetail';
import { DirectoryDetail } from './components/DirectoryDetail';
import { ViewToggle } from './components/ViewToggle';
import { TableView } from './components/TableView';
import { AnalyticsView } from './components/AnalyticsView';
import { CanopyLogo } from './components/CanopyLogo';
import { DemoOrientation } from './components/DemoOrientation';
import { GraphView } from './components/GraphView';
import { Settings } from './components/Settings';
import { WelcomeScreen } from './components/WelcomeScreen';
import { useWorkspace } from './stores/workspace';

export function App() {
  const { connected, repoConfig, loading, error, selectedFile, selectedDirectory, viewMode, saveNotice, disconnect, clearSelection } = useWorkspace();
  const showingDetails = Boolean(selectedFile || selectedDirectory);

  // Show welcome screen when not connected to a repo
  if (!connected) {
    return <WelcomeScreen />;
  }

  return (
    <div className="flex h-dvh flex-col bg-canvas text-text-primary">
      <header className="flex shrink-0 flex-col gap-2 border-b border-border px-3 py-2 sm:px-4 lg:flex-row lg:items-center lg:justify-between lg:py-3">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="flex shrink-0 items-center gap-2 text-text-primary">
            <CanopyLogo size={22} />
            <span className="font-brand text-base font-bold tracking-[0.01em]">CanopyTag</span>
          </h1>
          {repoConfig && (
            <div className="flex min-w-0 items-center gap-2">
              <div
                className="flex min-w-0 items-center gap-1.5 rounded border border-border bg-surface px-2 py-1 text-xs text-text-secondary"
                title={repoConfig.repoRoot}
              >
                <span className="font-mono truncate max-w-[200px]">{repoConfig.repoName}</span>
                {repoConfig.isDemo && (
                  <span className="text-[10px] px-1 py-0.5 rounded bg-canvas text-text-muted">demo</span>
                )}
              </div>
              <button
                onClick={disconnect}
                className="inline-flex shrink-0 items-center gap-1.5 rounded border border-border px-2 py-1.5 text-xs text-text-secondary transition-colors hover:border-accent hover:text-text-primary"
                title={`Return to the repo picker.\nCurrent repo: ${repoConfig.repoRoot}`}
                aria-label="Switch repository"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
                  <path d="M3 7v10a2 2 0 0 0 2 2h7" />
                  <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v3" />
                  <path d="M14 17h7" />
                  <path d="m18 13 4 4-4 4" />
                </svg>
                <span className="hidden sm:inline">Switch Repo</span>
              </button>
            </div>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-2 lg:gap-3">
          {saveNotice && (
            <span role="status" className="sr-only xl:not-sr-only xl:max-w-48 xl:truncate xl:text-xs xl:text-text-secondary">
              {saveNotice}
            </span>
          )}
          <DemoOrientation isDemo={repoConfig?.isDemo === true} />
          <ViewToggle />
          <Settings />
        </div>
      </header>

      {loading && <p className="text-text-muted text-sm p-3">Loading...</p>}
      {error && <p className="text-error text-sm p-3">Error: {error}</p>}

      {viewMode === 'table' || viewMode === 'projects' ? (
        <main className="flex-1 p-3 overflow-hidden">
          <TableView initialMode={viewMode === 'projects' ? 'projects' : 'files'} />
        </main>
      ) : viewMode === 'graph' ? (
        <GraphView />
      ) : viewMode === 'analytics' ? (
        <AnalyticsView />
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside className={`${showingDetails ? 'hidden md:flex' : 'flex'} min-w-0 flex-1 flex-col overflow-hidden md:w-64 md:flex-none md:border-r md:border-border xl:w-72`}>
            <FileTree />
          </aside>
          <main className={`${showingDetails ? 'block' : 'hidden md:block'} min-w-0 flex-1 overflow-y-auto p-3 sm:p-4`}>
            {showingDetails && <button type="button" onClick={clearSelection}
              className="mb-3 rounded border border-border px-3 py-1.5 text-sm text-text-secondary md:hidden">← Files</button>}
            {!loading && !selectedFile && !selectedDirectory && (
              <p className="text-text-muted text-sm">Select a file or directory to view details</p>
            )}
            {selectedFile && (
              <FileDetail key={selectedFile.path} file={selectedFile} />
            )}
            {selectedDirectory && !selectedFile && (
              <DirectoryDetail key={selectedDirectory.path} directory={selectedDirectory} />
            )}
          </main>
        </div>
      )}
    </div>
  );
}
