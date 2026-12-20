import type {
  ActivityEntry,
  AgentManifestEntry,
  AgentReviewAction,
  ArchivedTodo,
  Author,
  CanopyProfile,
  CanopyAnalytics,
  Comment,
  Feature,
  MergedFileRecord,
  ProjectDetail,
  ProjectStatus,
  ProjectSummary,
  StagedSuggestionPreview,
  Todo,
  TodoRecord,
  TodoStatus,
  TreeNode,
} from '../../shared/types';

import type { Assessment, AssessmentTarget } from '../../shared/assessment';

const BASE = '/api';
type SourceComment = { file: string; id: string; createdAt?: string };

async function apiError(res: Response): Promise<Error> {
  try {
    const body = await res.json() as { error?: string; statusCode?: number; message?: string };
    if (body.statusCode && body.message) return new Error(body.message);
    if (body.error) return new Error(body.error);
  } catch {
    // Fall back to the HTTP status when a route did not return structured JSON.
  }
  return new Error(`API error: ${res.status} ${res.statusText}`);
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw await apiError(res);
  return res.json();
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await apiError(res);
  return res.json();
}

async function del<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await apiError(res);
  return res.json();
}

export const api = {
  fetchAssessment: (target: AssessmentTarget) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(target)) if (value) query.set(key, value);
    return get<Assessment>(`/assessment?${query}`);
  },
  fetchTree: () => get<TreeNode[]>('/tree'),
  fetchFile: (path: string) => get<MergedFileRecord>(`/file?path=${encodeURIComponent(path)}`),
  fetchIndex: () => get<MergedFileRecord[]>('/index'),
  fetchTags: () => get<string[]>('/tags'),
  fetchFeatures: () => get<Record<string, Feature>>('/features'),
  fetchProjects: () => get<ProjectSummary[]>('/projects'),
  fetchProject: (project: string) =>
    get<ProjectDetail>(`/project?project=${encodeURIComponent(project)}`),

  updateProject: (project: string, data: Partial<{
    name: string;
    description: string;
    status: ProjectStatus;
    featureIds: string[];
    files: string[];
    openQuestions: string[];
    expectedFiles: string[];
    expectedFeatureIds: string[];
  }>) => post<ProjectDetail>('/project', { project, ...data }),

  updateFileMeta: (path: string, data: Partial<{
    title: string;
    summary: string;
    validity: number | null;
    clarity: number | null;
    completeness: number | null;
    stability: number | null;
    scoresReviewed: boolean;
    tags: string[];
    featureId: string;
    authorityLevel: string | null;
    status: string;
    ioMetadata: import('../../shared/types').IoMetadata | undefined;
    relatedFiles: (string | import('../../shared/types').FileRelation)[];
    reviewAnnotations: boolean;
  }>) => post<MergedFileRecord>('/file/meta', { path, ...data }),

  addTodo: (path: string, todo: { text: string; priority: number; tags?: string[]; createdBy?: Author; difficulty?: number; sourceComment?: SourceComment }) =>
    post<Todo>('/todo', { path, ...todo }),

  updateTodo: (path: string, todoId: string, updates: { status?: TodoStatus; expectedStatus?: TodoStatus; text?: string; priority?: number; tags?: string[]; difficulty?: number }) =>
    post<Todo>('/todo', { path, id: todoId, ...updates }),

  deleteTodo: (path: string, todoId: string) =>
    del<{ success: boolean }>('/todo', { path, todoId }),

  addProjectTodo: (project: string, todo: { text: string; priority: number; sourceComment?: SourceComment }) =>
    post<Todo>('/todo', { project, ...todo }),

  updateProjectTodo: (project: string, id: string, changes: { status?: TodoStatus; expectedStatus: TodoStatus; receipt?: string; text?: string; priority?: number }) =>
    post<Todo>('/todo', { project, id, ...changes }),

  archiveProjectTodo: (project: string, itemId: string) =>
    post<{ ok: boolean }>('/archive', { project, kind: 'todo', itemId }),

  fetchArchivedTodos: (params: { id?: string; file?: string; project?: string; limit?: string; offset?: string } = {}) =>
    get<{ entries: ArchivedTodo[]; total: number }>(`/archive/todos?${new URLSearchParams(params)}`),

  restoreTodo: (id: string, scope: { file?: string; project?: string; archived_at?: string }) =>
    post<Todo>('/archive/todos/restore', { id, ...scope }),

  fetchCommentFollowUps: (file: string) =>
    get<TodoRecord[]>(`/comment/follow-ups?file=${encodeURIComponent(file)}`),

  addComment: (path: string, comment: { text: string; author?: Author; type?: string; confidence?: number }) =>
    post<Comment>('/comment', { path, ...comment }),

  deleteComment: (path: string, commentId: string) =>
    del<{ ok: boolean }>('/comment', { path, commentId }),

  createFeature: (id: string, feature: { name: string; description?: string; tags?: string[]; status?: string }) =>
    post<Feature>('/features', { id, ...feature }),

  deleteFeature: (id: string) =>
    del<{ success: boolean }>('/features', { id }),

  fetchAgentNotes: () => get<import('../../shared/types').AgentNote[]>('/agent-notes'),

  acknowledgeAgentNote: (index: number) =>
    post<{ success: boolean }>('/agent-notes/acknowledge', { index }),

  fetchDirectory: (path: string) =>
    get<{ path: string; summary?: string; fileCount: number; openTodoCount: number }>(`/directory?path=${encodeURIComponent(path)}`),

  updateDirectorySummary: (path: string, summary: string) =>
    post<{ summary?: string }>('/directory/meta', { path, summary }),

  triggerRescan: () => post<{ success: boolean; output: string }>('/rescan', {}),

  archiveItem: (path: string, kind: 'todo' | 'comment', itemId: string) =>
    post<{ ok: boolean }>('/archive', { path, kind, itemId }),

  getSettings: () => get<Record<string, unknown>>('/settings'),

  updateSettings: (settings: Record<string, unknown>) =>
    post<{ ok: boolean }>('/settings', settings),

  fetchProfile: () => get<CanopyProfile>('/profile'),

  updateProfile: (profile: Partial<CanopyProfile> & { name?: string }) =>
    post<CanopyProfile>('/profile', profile),

  getConfig: () => get<{ repoRoot: string; repoName: string; isDemo: boolean }>('/config'),

  setRepoRoot: (path: string) =>
    post<{ repoRoot: string; repoName: string; isDemo: boolean }>('/config/repo', { path }),

  // Switches the backend to the bundled demo workspace. Must be a POST — a plain
  // GET /config only reports the current root and would leave the server pointed
  // at whatever repo was loaded before.
  setDemoRepo: () =>
    post<{ repoRoot: string; repoName: string; isDemo: boolean }>('/config/demo', {}),

  fetchAnalytics: () => get<CanopyAnalytics>('/analytics'),

  fetchManifest: () => get<AgentManifestEntry[]>('/manifest'),
  fetchActivity: () => get<ActivityEntry[]>('/activity'),
  previewSuggestion: (id: string) =>
    get<StagedSuggestionPreview>(`/activity/preview?id=${encodeURIComponent(id)}`),
  reviewActivity: (id: string, action: AgentReviewAction, note?: string, token?: string) =>
    post<AgentManifestEntry>('/activity/review', { id, action, note, token }),

  browse: (path?: string) =>
    get<{ path: string; parent: string; dirs: string[]; isGitRepo: boolean; hasCanopytag: boolean }>(
      `/config/browse${path ? `?path=${encodeURIComponent(path)}` : ''}`
    ),
};
