import { create } from 'zustand';
import type {
  AgentNote,
  CanopyAnalytics,
  CanopyProfile,
  Feature,
  MergedFileRecord,
  ProjectSummary,
  TreeNode,
  ViewMode,
} from '../../shared/types';
import { api } from '../lib/api';

interface RepoConfig {
  repoRoot: string;
  repoName: string;
  isDemo: boolean;
}

interface WorkspaceState {
  // Repo connection
  connected: boolean;
  repoConfig: RepoConfig | null;

  // Data
  tree: TreeNode[];
  selectedPath: string | null;
  selectedFile: MergedFileRecord | null;
  selectedDirectory: { path: string; summary?: string; fileCount: number; openTodoCount: number } | null;
  index: MergedFileRecord[];
  tags: string[];
  features: Record<string, Feature>;
  projects: ProjectSummary[];
  activeProjectId: string | null;
  projectGraphNavigationId: string | null;
  agentNotes: AgentNote[];
  analytics: CanopyAnalytics | null;
  profile: CanopyProfile | null;
  viewMode: ViewMode;
  searchQuery: string;
  loading: boolean;
  error: string | null;
  saveNotice: string | null;

  // Actions
  setRepoConfig: (config: RepoConfig) => void;
  disconnect: () => void;
  loadTree: () => Promise<void>;
  loadIndex: () => Promise<void>;
  loadTags: () => Promise<void>;
  loadFeatures: () => Promise<void>;
  loadProjects: () => Promise<void>;
  selectFile: (path: string) => Promise<void>;
  selectDirectory: (path: string) => Promise<void>;
  clearSelection: () => void;
  setViewMode: (mode: ViewMode) => void;
  openProject: (projectId: string) => void;
  openProjectGraph: (projectId: string) => void;
  clearProjectGraphNavigation: () => void;
  setSearchQuery: (query: string) => void;
  refreshSelectedFile: () => Promise<void>;
  flashSave: (path: string) => void;
  initialize: () => Promise<void>;
  loadAnalytics: () => Promise<void>;
  loadProfile: () => Promise<void>;
  updateProfile: (name: string) => Promise<void>;
}

// A fresh configuration is returned for each connection, even if the same
// folder is reopened. Ignore responses belonging to a previous selection.
function forConnection(get: () => WorkspaceState, set: (changes: Partial<WorkspaceState>) => void) {
  const { repoConfig } = get();
  return (changes: Partial<WorkspaceState>) => {
    if (get().repoConfig === repoConfig) set(changes);
  };
}

export const useWorkspace = create<WorkspaceState>((set, get, store) => ({
  connected: false,
  repoConfig: null,
  tree: [],
  selectedPath: null,
  selectedFile: null,
  selectedDirectory: null,
  index: [],
  tags: [],
  features: {},
  projects: [],
  activeProjectId: null,
  projectGraphNavigationId: null,
  agentNotes: [],
  analytics: null,
  profile: null,
  viewMode: 'explorer',
  searchQuery: '',
  loading: false,
  error: null,
  saveNotice: null,

  setRepoConfig: (config) => set({ repoConfig: config }),

  disconnect: () => set(store.getInitialState()),

  initialize: async () => {
    const apply = forConnection(get, set);
    set({ loading: true, error: null });
    try {
      const [tree, tags, features, projects, index, agentNotes, profile, analytics] = await Promise.all([
        api.fetchTree(),
        api.fetchTags(),
        api.fetchFeatures(),
        api.fetchProjects(),
        api.fetchIndex(),
        api.fetchAgentNotes(),
        api.fetchProfile(),
        api.fetchAnalytics().catch(() => null),  // optional — don't fail init
      ]);
      apply({ tree, tags, features, projects, index, agentNotes, analytics, profile, loading: false, connected: true });
    } catch (err: any) {
      apply({ error: err.message, loading: false, repoConfig: null });
      throw err;
    }
  },

  loadTree: async () => {
    const apply = forConnection(get, set);
    try {
      const tree = await api.fetchTree();
      apply({ tree });
    } catch (err: any) {
      apply({ error: err.message });
    }
  },

  loadIndex: async () => {
    const apply = forConnection(get, set);
    try {
      const index = await api.fetchIndex();
      apply({ index });
    } catch (err: any) {
      apply({ error: err.message });
    }
  },

  loadTags: async () => {
    const apply = forConnection(get, set);
    try {
      const tags = await api.fetchTags();
      apply({ tags });
    } catch (err: any) {
      apply({ error: err.message });
    }
  },

  loadFeatures: async () => {
    const apply = forConnection(get, set);
    try {
      const features = await api.fetchFeatures();
      apply({ features });
    } catch (err: any) {
      apply({ error: err.message });
    }
  },

  loadAnalytics: async () => {
    const apply = forConnection(get, set);
    try {
      const analytics = await api.fetchAnalytics();
      apply({ analytics });
    } catch { /* analytics optional — silent failure */ }
  },

  loadProfile: async () => {
    const apply = forConnection(get, set);
    try {
      const profile = await api.fetchProfile();
      apply({ profile });
    } catch (err: any) {
      apply({ error: err.message });
    }
  },

  loadProjects: async () => {
    const apply = forConnection(get, set);
    try {
      const projects = await api.fetchProjects();
      apply({ projects });
    } catch (err: any) {
      apply({ error: err.message });
    }
  },

  updateProfile: async (name: string) => {
    const apply = forConnection(get, set);
    try {
      const profile = await api.updateProfile({ name });
      apply({ profile });
    } catch (err: any) {
      apply({ error: err.message });
      throw err;
    }
  },

  selectFile: async (path: string) => {
    const apply = forConnection(get, set);
    set({ selectedPath: path, selectedDirectory: null, loading: true, error: null });
    try {
      const file = await api.fetchFile(path);
      if (get().selectedPath === path) apply({ selectedFile: file, loading: false });
    } catch (err: any) {
      if (get().selectedPath === path) apply({ selectedFile: null, error: err.message, loading: false });
    }
  },

  selectDirectory: async (path: string) => {
    const apply = forConnection(get, set);
    set({ selectedPath: path, selectedFile: null, loading: true, error: null });
    try {
      const dir = await api.fetchDirectory(path);
      if (get().selectedPath === path) apply({ selectedDirectory: dir, loading: false });
    } catch (err: any) {
      if (get().selectedPath === path) apply({ selectedDirectory: null, error: err.message, loading: false });
    }
  },

  clearSelection: () => set({ selectedPath: null, selectedFile: null, selectedDirectory: null, loading: false, error: null }),

  setViewMode: (mode) => set({ viewMode: mode }),
  openProject: (projectId) => set({ activeProjectId: projectId, viewMode: 'table' }),
  openProjectGraph: (projectId) => set({
    activeProjectId: projectId,
    projectGraphNavigationId: projectId,
    viewMode: 'graph',
  }),
  clearProjectGraphNavigation: () => set({ projectGraphNavigationId: null }),
  setSearchQuery: (query) => set({ searchQuery: query }),

  flashSave: (filePath: string) => {
    const apply = forConnection(get, set);
    set({ saveNotice: `Saved → canopy.json (${filePath})` });
    setTimeout(() => apply({ saveNotice: null }), 2500);
  },

  refreshSelectedFile: async () => {
    const { selectedPath, flashSave, repoConfig } = get();
    if (selectedPath) {
      try {
        const file = await api.fetchFile(selectedPath);
        if (get().repoConfig !== repoConfig) return;
        const index = await api.fetchIndex();
        if (get().repoConfig !== repoConfig) return;
        set(get().selectedPath === selectedPath ? { selectedFile: file, index } : { index });
        flashSave(selectedPath);
      } catch (err: any) {
        if (get().repoConfig === repoConfig) set({ error: err.message });
      }
    }
  },
}));
