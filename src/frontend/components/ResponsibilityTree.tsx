import { useMemo, useState } from 'react';
import type { RelationType, TreeNode } from '../../shared/types';
import { buildResponsibilityIndex, type ResponsibilityLink } from '../lib/responsibilities';
import { useWorkspace } from '../stores/workspace';

const RELATION_LABELS: Record<RelationType, [outgoing: string, incoming: string]> = {
  'doc-for': ['Documents', 'Documented by'],
  'test-of': ['Tests', 'Tested by'],
  implements: ['Implements', 'Implemented by'],
  'procedure-for': ['Procedure for', 'Has procedure'],
  'audit-of': ['Audits', 'Audited by'],
  'update-on': ['Updates', 'Updated by'],
  'fed-by': ['Fed by', 'Feeds'],
};

function relationLabel({ relation, direction }: ResponsibilityLink): string {
  const labels = relation && RELATION_LABELS[relation];
  return direction === 'outgoing' ? labels?.[0] ?? 'Links to' : labels?.[1] ?? 'Linked from';
}

function indexPhysicalTree(nodes: TreeNode[], paths = new Map<string, TreeNode>()): Map<string, TreeNode> {
  for (const node of nodes) {
    paths.set(node.path, node);
    if (node.children) indexPhysicalTree(node.children, paths);
  }
  return paths;
}

interface PathTreeContext {
  index: ReturnType<typeof buildResponsibilityIndex>;
  physicalPaths: Map<string, TreeNode>;
  features: ReturnType<typeof useWorkspace.getState>['features'];
  selectedPath: string | null;
  selectFile: (path: string) => Promise<void>;
  selectDirectory: (path: string) => Promise<void>;
}

function PathBranch({ path, context, trail, link }: {
  path: string;
  context: PathTreeContext;
  trail: readonly string[];
  link?: ResponsibilityLink;
}) {
  const [expanded, setExpanded] = useState(false);
  const { index, physicalPaths, features, selectedPath, selectFile, selectDirectory } = context;
  const record = index.filesByPath.get(path);
  const node = physicalPaths.get(path);
  const repeated = trail.includes(path);
  const links = repeated ? undefined : index.linksByPath.get(path);
  const feature = record?.featureId && (features[record.featureId]?.name ?? record.featureId);
  const metadata = [link && relationLabel(link), feature, record?.status].filter(Boolean).join(' · ');
  const pathClass = 'block font-mono text-xs leading-5 [overflow-wrap:anywhere]';

  return (
    <li className="min-w-0 py-1">
      <div className="flex items-start gap-1">
        {Boolean(links?.length) && (
          <button type="button" aria-expanded={expanded} aria-label={`Relationships for ${path}`}
            onClick={() => setExpanded(value => !value)}
            className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded text-text-muted hover:bg-surface-hover hover:text-text-primary">
            <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
          </button>
        )}
        <div className="min-w-0 flex-1">
          {metadata && <div className="px-2 pt-1 text-xs leading-4 text-text-muted [overflow-wrap:anywhere]">{metadata}</div>}
          {node ? (
            <button type="button" aria-current={selectedPath === path ? 'true' : undefined}
              onClick={() => void (node.isFolder ? selectDirectory(path) : selectFile(path))}
              className={`w-full rounded px-2 py-1 text-left hover:bg-surface-hover ${selectedPath === path ? 'bg-surface-hover text-accent' : 'text-text-primary'}`}>
              <span className={pathClass}>{path}</span>
            </button>
          ) : (
            <div className="px-2 py-1 text-text-secondary">
              <span className={pathClass}>{path}</span>
              <span className="text-xs text-text-muted">Unavailable in Files</span>
            </div>
          )}
        </div>
      </div>
      {expanded && links && (
        <ul className={`border-l border-border ${trail.length < 3 ? 'ml-3 pl-2' : 'pl-1'}`}>
          {links.map(related => (
            <PathBranch key={JSON.stringify([related.path, related.relation, related.direction])}
              path={related.path} context={context} trail={[...trail, path]} link={related} />
          ))}
        </ul>
      )}
    </li>
  );
}

function TagBranch({ branch, context }: {
  branch: PathTreeContext['index']['branches'][number];
  context: PathTreeContext;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <li className="border-b border-border last:border-b-0">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}
        className="flex w-full min-w-0 items-baseline gap-2 rounded px-2 py-2 text-left text-sm font-medium hover:bg-surface-hover">
        <span aria-hidden="true" className="w-3 shrink-0 text-text-muted">{expanded ? '▾' : '▸'}</span>
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{branch.tag}</span>
        <span className="shrink-0 text-xs tabular-nums text-text-muted">{branch.files.length}</span>
      </button>
      {expanded && (
        <ul className="mb-1 ml-3 border-l border-border pl-1">
          {branch.files.map(file => <PathBranch key={file.path} path={file.path} context={context} trail={[]} />)}
        </ul>
      )}
    </li>
  );
}

export default function ResponsibilityTree() {
  const records = useWorkspace(state => state.index);
  const tree = useWorkspace(state => state.tree);
  const features = useWorkspace(state => state.features);
  const selectedPath = useWorkspace(state => state.selectedPath);
  const selectFile = useWorkspace(state => state.selectFile);
  const selectDirectory = useWorkspace(state => state.selectDirectory);
  const [filter, setFilter] = useState('');
  const index = useMemo(() => buildResponsibilityIndex(records), [records]);
  const physicalPaths = useMemo(() => indexPhysicalTree(tree), [tree]);
  const term = filter.trim().toLowerCase();
  const branches = index.branches.filter(branch => branch.tag.toLowerCase().includes(term)
    || branch.files.some(file => file.path.toLowerCase().includes(term)));
  const context = { index, physicalPaths, features, selectedPath, selectFile, selectDirectory };

  return (
    <nav aria-label="Responsibility tree" className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 space-y-2 border-b border-border p-2">
        <input type="search" aria-label="Filter responsibilities" placeholder="Filter by tag or path…"
          value={filter} onChange={event => setFilter(event.target.value)}
          className="w-full rounded border border-border bg-surface px-2 py-1 text-sm text-text-primary placeholder-text-muted focus:border-accent" />
        <p className="px-1 text-xs leading-5 text-text-secondary">Grouped by recorded tags. Expand a file to follow its relationships.</p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
        {branches.length > 0 ? (
          <ul>{branches.map(branch => <TagBranch key={branch.tag} branch={branch} context={context} />)}</ul>
        ) : (
          <p className="p-2 text-sm text-text-muted">
            {term ? 'No tags match this filter.' : 'Add a tag to a file to start a responsibility branch.'}
          </p>
        )}
      </div>
    </nav>
  );
}
