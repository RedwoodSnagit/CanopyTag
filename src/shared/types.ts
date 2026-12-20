// ---- Canopy schema (snake_case on disk, camelCase in TS) ----
// Note: Enum string VALUES (like 'in_progress') intentionally match the on-disk
// format. Only object KEYS are transformed by case-transform. Enum values are
// stable data, not structural keys.

export type Priority = 1 | 2 | 3 | 4 | 5;
export const TODO_STATUSES = ['open', 'in_progress', 'done', 'deferred', 'dismissed'] as const;
export type TodoStatus = (typeof TODO_STATUSES)[number];

export function isInactiveTodoStatus(status: TodoStatus): boolean {
  return status === 'done' || status === 'deferred' || status === 'dismissed';
}
export type FileStatus = 'active' | 'draft' | 'deprecated' | 'experimental' | 'superseded' | 'archived';
export type AuthorityLevel = 'idea' | 'blueprint' | 'guideline' | 'specification' | 'standard';
export type AuthorRole = 'human' | 'agent';
export type CommentType = 'finding' | 'bug' | 'improvement' | 'note';
export type Confidence = 1 | 2 | 3 | 4 | 5;
export type Difficulty = 1 | 2 | 3 | 4 | 5;
export type ArchiveRetention = 'off' | '1d' | '7d' | '30d';

// ---- Lifecycle marks ----
// Optional, additive trust metadata for files whose interpretation depends on
// review state, a temporary window, a successor, or another explicit boundary.

export type LifecycleMarkType =
  | 'temporary_contract'
  | 'condensation_artifact'
  | 'provisional'
  | 'superseded'
  | 'review_needed';

export type LifecycleMarkState = 'open' | 'resolved';

export type RetrievalTreatment =
  | 'normal'
  | 'include_with_warning'
  | 'deprioritize'
  | 'exclude_by_default';

export type TemporalDependence =
  | 'none'
  | 'date_bound'
  | 'event_bound'
  | 'release_bound'
  | 'version_bound';

export interface LifecycleMark {
  id: string;
  type: LifecycleMarkType;
  state?: LifecycleMarkState;
  reason: string;
  createdAt: string;
  createdBy: Author;
  reviewAfter?: string;
  expiresAt?: string;
  temporalDependence?: TemporalDependence;
  temporalNote?: string;
  resolvedAt?: string;
  supersededBy?: string[];
  sourceFiles?: string[];
  retrievalTreatment?: RetrievalTreatment;
}

// ---- Relationship types for file connections ----
// Used in relatedFiles to express HOW files are connected, not just THAT they are.
// Enables filtered traversal: "show me implementations" vs "show me docs"

export type RelationType =
  | 'doc-for'        // documentation of
  | 'test-of'        // validates/tests
  | 'implements'     // code that realizes a spec
  | 'procedure-for'  // checklist, improvement plan, workflow
  | 'audit-of'       // review, findings
  | 'update-on'      // progress log, changelog (transient)
  | 'fed-by';        // data dependency / pipeline input

export type Closeness = 1 | 2 | 3 | 4 | 5;
// 5 = can't understand this file without that one (spec ↔ implementation)
// 4 = you should read this (test, direct dependency)
// 3 = useful context (sibling in same feature)
// 2 = loosely related (same subsystem, different feature)
// 1 = neighborhood (same directory, tagged similarly)

export interface FileRelation {
  path: string;
  closeness?: Closeness;       // default 3 if omitted
  relation?: RelationType;     // default untyped if omitted
}

// Backward compat: accept bare strings or rich objects
export type RelatedFileEntry = string | FileRelation;

// Normalize any entry to a FileRelation
export function normalizeRelation(entry: RelatedFileEntry): FileRelation {
  if (typeof entry === 'string') {
    return { path: entry };
  }
  return entry;
}

// Structured author signature — supports both legacy string and rich format
// Legacy: "human" | "agent" (backward compatible)
// Rich: { role: "human", name: "jeff" } or { role: "agent", name: "claude-opus", session: "..." }
export interface AuthorSignature {
  role: AuthorRole;
  name?: string;       // e.g. "jeff", "claude-opus", "cursor"
  session?: string;    // optional session/run identifier
}

// Accept both legacy string and structured signature
export type Author = AuthorRole | AuthorSignature;

// Helper to normalize legacy string authors to structured format
export function normalizeAuthor(author: Author): AuthorSignature {
  if (typeof author === 'string') {
    return { role: author };
  }
  return author;
}

// ---- Agent attribution ----
//
// Agent writes must record which model acted, not merely that "an agent" did.
// A role word carries no accountability signal: it cannot answer "which model
// produced the work I later had to fix", which is the whole point of recording
// an agent author. Role words are therefore treated as missing attribution
// rather than as a name.

export const UNATTRIBUTED_AGENT_NAME = 'unattributed';

const AGENT_ROLE_WORDS = new Set([
  'agent', 'assistant', 'ai', 'bot', 'model', 'llm',
  'unattributed', 'unknown', 'anonymous', 'none',
]);

/** True when an agent name is absent or is a role word rather than a model identity. */
export function isUnattributedAgentName(name: string | null | undefined): boolean {
  if (name == null) return true;
  const trimmed = name.trim().toLowerCase();
  return trimmed.length === 0 || AGENT_ROLE_WORDS.has(trimmed);
}

/** True when an author is an agent whose model identity was never recorded. */
export function isUnattributedAgent(author: Author | undefined): boolean {
  if (author === undefined) return false;
  const signature = normalizeAuthor(author);
  if (signature.role !== 'agent') return false;
  return isUnattributedAgentName(signature.name);
}

export interface CanopyProfile {
  version: number;
  currentAuthor: AuthorSignature;
}

// ---- Briefs and checks ----
//
// A brief routes an agent to the documents that hold the detail; it does not
// restate them. A check says how work on the record is verified. Objective
// checks are commands; subjective checks name the principles they are judged
// against, the structure of the audit, and the role that judges. CanopyTag
// stores and displays `run`; it never executes it.

export const CHECK_KINDS = ['objective', 'subjective'] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];

/**
 * Words a brief should hold. A guide, not a limit: a longer brief is stored
 * and warned about, never refused. Link targets and single path or URL
 * tokens are cheap by design.
 */
export const BRIEF_MAX_WORDS = 100;

export interface ObjectiveCheck {
  kind: 'objective';
  /** The command, written as it is typed from the repository root. Display only. */
  run: string;
  /** What passing looks like, such as "exit 0, no failures". */
  pass: string;
  /** Path, glob, or area the check covers; defaults to the owning record. */
  scope?: string;
  label?: string;
}

export interface SubjectiveCheck {
  kind: 'subjective';
  /** The document the work is judged against: a repo path (may carry #anchor) or a URL. */
  principles: string;
  /** The structure of the audit: a rubric or review-sheet path, or a short phrase. */
  audit: string;
  /** A role such as owner or design-reviewer, never a person's name. */
  judge: string;
  label?: string;
}

export type Check = ObjectiveCheck | SubjectiveCheck;

/** Optional routing fields shared by projects, features, directories, and TODOs. */
export interface Briefed {
  brief?: string;
  checks?: Check[];
}

export interface Todo extends Briefed {
  id: string;
  /** Previous full IDs, kept on the task when it moves to the archive. */
  aliases?: string[];
  text: string;
  priority: Priority;
  difficulty?: Difficulty;
  status: TodoStatus;
  tags?: string[];
  createdAt: string;             // ISO-8601 UTC
  completedAt?: string;          // ISO-8601 UTC, set when status → done
  createdBy: Author;
  sourceComment?: TodoCommentRef;
  /** Evidence of work on this TODO: pull requests that implement it, validations of its checks. */
  receipts?: ActionReceipt[];
}

export interface TodoCommentRef {
  file: string;
  commentId: string;
  createdAt: string;
}

// Project-owned TODOs may opt into this richer execution packet. File TODOs
// remain the lightweight Todo contract, and every existing project TODO is a
// valid Task because all project-only fields are additive.
export const TASK_DEPENDENCY_TYPES = ['blocks', 'depends_on', 'parent_child', 'related'] as const;
export type TaskDependencyType = (typeof TASK_DEPENDENCY_TYPES)[number];

export interface TaskDependency {
  type: TaskDependencyType;
  taskId: string;
  reason?: string;
}

// A pull_request ref is "#123" for this repository's own PRs, or
// "owner/repo#123" for another repository's.
export const RESOURCE_KINDS = [
  'file', 'component', 'documentation', 'tool', 'procedure', 'dataset', 'artifact', 'command', 'test', 'output',
  'pull_request',
] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

export const RESOURCE_ROLES = [
  'implements', 'governs', 'use_for', 'input', 'validates', 'must_produce', 'reference',
] as const;
export type ResourceRole = (typeof RESOURCE_ROLES)[number];

export interface ResourceRef {
  kind: ResourceKind;
  role: ResourceRole;
  ref: string;
  label?: string;
}

export type ActionReceiptKind = 'change' | 'commit' | 'validation' | 'output' | 'review' | 'decision';
export type ActionReceiptOutcome = 'recorded' | 'passed' | 'failed' | 'accepted' | 'rejected';

export interface ActionReceipt {
  id: string;
  kind: ActionReceiptKind;
  outcome: ActionReceiptOutcome;
  summary: string;
  actor: Author;
  recordedAt: string;
  /** Original human answer. The receipt actor and recording time describe the import. */
  decision?: {
    question: string;
    choice: string;
    words: string;
    answeredBy: string;
    answeredAt: string;
  };
  resources?: ResourceRef[];
  residualRisk?: string;
  /**
   * The check on the same TODO that this receipt is evidence for: the check's
   * label, or its 1-based number when it has no label. Set on validation
   * receipts, whose linked pull request carries the role `validates`.
   */
  check?: string;
}

export interface Task extends Todo {
  whyNow?: string;
  acceptance?: string[];
  dependencies?: TaskDependency[];
  milestoneId?: string;
  owners?: Author[];
  reviewers?: Author[];
  openQuestions?: string[];
  ownedPaths?: string[];
  excludedPaths?: string[];
  resources?: ResourceRef[];
  residualRisks?: string[];
}

export interface Milestone {
  id: string;
  name: string;
  description?: string;
  targetAt?: string;
  completedAt?: string;
}

export type TaskReadinessState = 'ready' | 'blocked' | 'claimed' | Exclude<TodoStatus, 'open'>;
export type TaskReadinessBlockerKind = 'dependency' | 'decision' | 'claim' | 'invalid';

export interface TaskReadinessBlocker {
  kind: TaskReadinessBlockerKind;
  message: string;
  ref?: string;
}

export interface TaskClaimSummary {
  id: string;
  owner: string;
  session?: string;
  summary: string;
  expiresAt: string;
}

export interface TaskReadiness {
  taskId: string;
  state: TaskReadinessState;
  blockers: TaskReadinessBlocker[];
  claims: TaskClaimSummary[];
}

export interface Comment {
  id?: string;                   // Optional for backward compat with legacy data
  text: string;
  author: Author;
  createdAt: string;             // ISO-8601 UTC
  type?: CommentType;
  confidence?: Confidence;
  liveEventId?: string;
  liveSource?: { commit: string; contentSha256: string };
}

export interface IoMetadata {
  inputs?: string[];       // What this script/module takes: ["source directory", "export settings JSON"]
  outputs?: string[];      // What it produces: ["archive file", "checksums"]
}

export interface FileCanopy {
  title?: string;      // Human-readable name, e.g. "Project playbook" for AGENT.md
  summary?: string;
  ioMetadata?: IoMetadata;  // Optional — for entrypoints and scripts with clear I/O contracts
  // Quality dimensions (1-5 scale, editable)
  validity?: number;
  clarity?: number;
  completeness?: number;
  stability?: number;
  // Scores review flag — false means agent-scored, pending human review
  scoresReviewed?: boolean;
  // ISO date — when someone last reviewed this file's annotations for accuracy
  lastReviewed?: string;
  lastReviewedBy?: Author;
  tags?: string[];
  featureId?: string;
  authorityLevel?: AuthorityLevel;
  status?: FileStatus;
  todos?: Todo[];
  comments?: Comment[];
  relatedFiles?: RelatedFileEntry[];
  lifecycleMarks?: LifecycleMark[];
  locked?: boolean;  // When true, MCP write tools refuse metadata changes. Comments always allowed.
}

// ---- Authority health check ----
// Compares declared authority against quality sub-scores.
// Mismatch is the interesting signal — not the score itself.

export interface AuthorityHealth {
  authorityLevel: AuthorityLevel;
  expectedRange: [number, number];  // min/max aggregate for this authority
  aggregate: number;                // sum of validity + clarity + completeness + stability (0-20)
  scoredCount: number;               // compare against expectedRange only at 4/4
  status: 'healthy' | 'underscored' | 'promotion-candidate' | 'partial' | 'unscored';
}

const AUTHORITY_EXPECTED: Record<AuthorityLevel, [number, number]> = {
  idea:          [0, 8],
  blueprint:     [5, 12],
  guideline:     [8, 16],
  specification: [12, 20],
  standard:      [16, 20],
};

function isAuthorityLevel(value: string): value is AuthorityLevel {
  return value in AUTHORITY_EXPECTED;
}

export function checkAuthorityHealth(fc: FileCanopy): AuthorityHealth | null {
  if (!fc.authorityLevel) return null;
  if (!isAuthorityLevel(fc.authorityLevel)) return null;
  const level = fc.authorityLevel;
  const range = AUTHORITY_EXPECTED[level];
  const scores = [fc.validity, fc.clarity, fc.completeness, fc.stability];
  const defined = scores.filter((s): s is number => s != null);
  const aggregate = defined.reduce((a, b) => a + b, 0);
  const [min, max] = range;
  let status: AuthorityHealth['status'];
  if (!defined.length) {
    status = 'unscored';
  } else if (defined.length < scores.length) {
    status = 'partial';
  } else if (aggregate < min) {
    status = 'underscored';  // red flag: spec is unclear/unstable
  } else if (aggregate > max && fc.authorityLevel !== 'standard') {
    status = 'promotion-candidate';  // idea scoring like a guideline
  } else {
    status = 'healthy';
  }
  return { authorityLevel: level, expectedRange: [min, max], aggregate, scoredCount: defined.length, status };
}

export type FeaturePromotionStatus = 'seed' | 'emerging' | 'endorsed' | 'retired';

export interface Feature extends Briefed {
  name: string;
  description?: string;
  tags?: string[];
  status?: FileStatus;
  // Feature records are lightweight cards, not duplicate file metadata.
  // Keep detailed truth in files; use these fields to tell agents where to start.
  canonicalFile?: string;
  owners?: Author[];
  openQuestions?: string[];
  promotionStatus?: FeaturePromotionStatus;
}

// A project is a thin, multi-file work/context umbrella. It deliberately does
// not model boards, sprints, estimates, or nested project-management state.
export type ProjectStatus = 'active' | 'paused' | 'done';

export const PROJECT_HEALTH = ['on_track', 'at_risk', 'waiting_on_human'] as const;
export type ProjectHealth = (typeof PROJECT_HEALTH)[number];

/**
 * The one hand-written line a status rollup leads with: the outcome the
 * project is driving at and whether it is on track. Everything else in a
 * rollup is generated, so this is the only judgment it carries.
 */
export interface ProjectStateLine {
  outcome: string;
  health: ProjectHealth;
  updatedAt: string;
  updatedBy: Author;
}

export interface Project extends Briefed {
  id: string;
  /** Prior full IDs retained for historical references. */
  aliases?: string[];
  name: string;
  description?: string;
  status: ProjectStatus;
  stateLine?: ProjectStateLine;
  owners?: Author[];
  featureIds?: string[];
  files?: string[];
  todos?: Task[];
  milestones?: Milestone[];
  openQuestions?: string[];
  createdAt: string;
  createdBy: Author;
  completedAt?: string;
}

/** Compact project context inherited by a linked file at read time. */
export interface ProjectFileContext {
  id: string;
  name: string;
  description?: string;
  status: ProjectStatus;
  openQuestions?: string[];
  todos: Task[];
}

/** Count-bearing project list record shared by the HTTP API and UI. */
export interface ProjectSummary {
  project: Project;
  fileCount: number;
  todoCount: number;
  openTodoCount: number;
  readyTaskCount: number;
  blockedTaskCount: number;
  claimedTaskCount: number;
  milestoneCount: number;
}

export interface AgentNote {
  text: string;
  agent: string;         // agent name, e.g. "claude-opus"
  createdAt: string;     // ISO-8601 UTC
  acknowledged?: boolean; // human sets true to dismiss
}

/** `summary` says what a directory is; `brief` says where to start reading. */
export interface DirectorySummary extends Briefed {
  summary?: string;
}

// Authored scope sets identify the small repository surfaces whose routing
// context should be complete for a named purpose. Generated candidates use the
// separate ScopeMembershipProposalArtifact contract below and never become
// members merely because a provider emitted them.
export type ScopeSubjectKind = 'file' | 'directory';
export type ScopeMemberRole =
  | 'component'
  | 'entrypoint'
  | 'canonical_document'
  | 'test'
  | 'resource';

export interface ScopeSetMember {
  path: string;
  kind: ScopeSubjectKind;
  role?: ScopeMemberRole;
}

export interface ScopeSet {
  name: string;
  description?: string;
  members: ScopeSetMember[];
}

export interface ScopeMembershipProposal {
  scopeSetId: string;
  path: string;
  kind: ScopeSubjectKind;
  role?: ScopeMemberRole;
  rationale?: string;
  evidence?: string[];
}

/** Provider-owned generated sidecar; proposals never affect authored coverage. */
export interface ScopeMembershipProposalArtifact {
  version: 1;
  provider: string;
  artifactFingerprint: string;
  generatedAt: string;
  freshUntil: string;
  proposals: ScopeMembershipProposal[];
}

export interface Canopy {
  version: number;
  repoRoot: string;
  /**
   * Legacy. CanopyTag no longer writes it: a timestamp every write changes
   * made any two branches that each wrote once conflict on the same line.
   * Older files may still carry it; the next write drops it.
   */
  lastModifiedAt?: string;
  agentNotes?: AgentNote[];  // top-level handoff messages from agents
  files: Record<string, FileCanopy>;
  directories?: Record<string, DirectorySummary>;  // human-facing context only
  features: Record<string, Feature>;
  projects?: Record<string, Project>;
  scopeSets?: Record<string, ScopeSet>;
  todoIdHighWater?: number;
  commentIdHighWater?: number;
}

// ---- Settings and archive ----

export interface CanopySettings {
  archiveRetention: ArchiveRetention;
  analyticsEnabled?: boolean;
  /** Defaults for `status --glance`; paths are repo-relative. Read by the CLI, kept by the web UI. */
  glance?: { since?: string; claims?: string; prs?: string };
}

interface ArchiveRecord {
  archivedAt: string;
}

export type ArchivedTodo = ArchiveRecord & { kind: 'todo'; item: Task } & (
  { filePath: string; projectId?: never } | { projectId: string; filePath?: never }
);
export type ArchivedItem = ArchivedTodo | (ArchiveRecord & { kind: 'comment'; filePath: string; item: Comment });

export interface TodoRecord {
  item: Task;
  filePath?: string;
  projectId?: string;
  archivedAt?: string;
}

export interface CanopyArchive {
  version: number;
  items: ArchivedItem[];
}

// ---- Analytics types ----

export interface FileAnalyticsTotal {
  readCount: number;
  editCount: number;
  writeCount: number;
  canopyQueryCount: number;
  grepHitCount?: number;
  globHitCount?: number;
  ripgrepHitCount?: number;
}

export interface FileAnalyticsDayBucket {
  readCount?: number;
  editCount?: number;
  writeCount?: number;
  canopyQueryCount?: number;
  grepHitCount?: number;
  globHitCount?: number;
  ripgrepHitCount?: number;
}

export interface FileAnalytics {
  total: FileAnalyticsTotal;
  days: Record<string, FileAnalyticsDayBucket>;  // keyed YYYY-MM-DD
  firstAccessedAt: string;   // ISO-8601 datetime
  lastAccessedAt: string;    // ISO-8601 datetime
}

export interface DailyAnalytics {
  grepCount: number;
  globCount: number;
  ripgrepCount?: number;
  uniqueFilesAccessed: number;
}

export interface CanopyAnalytics {
  version: 1;
  clearedBefore?: string;  // YYYY-MM-DD; present if data has been pruned
  files: Record<string, FileAnalytics>;
  daily: Record<string, DailyAnalytics>;  // keyed YYYY-MM-DD
}

// ---- Local active-work claims ----
//
// Ephemeral coordination is deliberately separate from authored canopy.json
// metadata and the review-oriented agent_manifest.json activity feed.

export type WorkClaimState = 'active' | 'released';
export type WorkClaimPathKind = 'file' | 'directory' | 'unknown';

export interface WorkClaimPath {
  path: string;
  kind: WorkClaimPathKind;
}

/** A claim's TODO: a file TODO carries its file, a project TODO its project ID. */
export interface WorkClaimTodoLink {
  file?: string;
  projectId?: string;
  id: string;
}

export interface WorkClaim {
  id: string;
  paths: WorkClaimPath[];
  owner: string;
  session?: string;
  summary: string;
  branch?: string;
  exclusive: boolean;
  state: WorkClaimState;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  releasedAt?: string;
  releaseNote?: string;
  todo?: WorkClaimTodoLink;
}

export interface ActiveWorkState {
  version: 1;
  claims: WorkClaim[];
}

// ---- Repo index types (subset of fields we consume) ----

export interface RepoIndexItem {
  path: string;
  title: string;
  kind: string;
  subsystem: string;
  summary: string;
  authorityLevel?: AuthorityLevel;
  status: FileStatus;
  tags: string[];
  dependsOn?: string[];
  relatedDocs?: string[];
  relatedTests?: string[];
  qualityScore?: number;
  qualityConfidence?: number;
  validity?: number;
  clarity?: number;
  completeness?: number;
  stability?: number;
}

// ---- Merged record (what the UI works with) ----

export interface MergedFileRecord {
  path: string;
  extension: string;
  title?: string;
  kind?: string;
  subsystem?: string;
  summary?: string;
  authorityLevel?: AuthorityLevel;
  status?: FileStatus;
  tags: string[];
  validity?: number;
  clarity?: number;
  completeness?: number;
  stability?: number;
  scoresReviewed?: boolean;
  lastModified?: string;  // ISO date from git, auto-populated
  lastReviewed?: string;  // ISO date from canopy, set only by an explicit annotation accuracy review
  lastReviewedBy?: Author;
  qualityScore?: number;
  dependsOn?: string[];
  ioMetadata?: IoMetadata;
  featureId?: string;
  todos: Todo[];
  comments: Comment[];
  relatedFiles: FileRelation[];
  lifecycleMarks?: LifecycleMark[];
  openTodoCount: number;
  authorityHealth?: AuthorityHealth;
  highestPriority?: Priority;
  /** Project backlinks and inherited read-only tasks, resolved at read time. */
  projects: ProjectFileContext[];
}

export interface ProjectLinkedFile {
  path: string;
  annotated: boolean;
  record: MergedFileRecord;
}

export interface ProjectFeatureContext {
  id: string;
  feature?: Feature;
}

export interface ProjectDetail {
  project: Project;
  files: ProjectLinkedFile[];
  features: ProjectFeatureContext[];
  recentActivity: AgentManifestEntry[];
  openTodoCount: number;
  taskReadiness: TaskReadiness[];
}

// Operational freshness states surfaced today in UI/CLI/MCP.
// `Stale` is still a documented/manual concept, but there is not yet a
// persisted override/editor for it, so it is intentionally not emitted here.
export type FreshnessStatus = 'fresh' | 'review-drift' | 'unknown';

interface FreshnessSubject {
  lastModified?: string;
  lastReviewed?: string;
  relatedModifiedDates?: string[];
}

export function checkFreshness(item: FreshnessSubject): FreshnessStatus | null {
  if (!item.lastModified && !item.lastReviewed && !item.relatedModifiedDates?.length) return null;
  if (!item.lastReviewed) return 'unknown';

  const reviewedAt = item.lastReviewed.slice(0, 10);
  const driftDates = [item.lastModified, ...(item.relatedModifiedDates ?? [])]
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .map(value => value.slice(0, 10));

  // A review date alone cannot prove freshness. Git evidence may be absent for
  // untracked files, unavailable repositories, or incomplete relation lookup.
  if (driftDates.length === 0) return 'unknown';

  return driftDates.some(date => reviewedAt < date) ? 'review-drift' : 'fresh';
}

// ---- Agent manifest sidecar ----
//
// The filename is still `agent_manifest.json`, but operationally this now acts
// as an agent activity / review feed. Agent-authored changes are useful
// immediately in canopy.json; the sidecar exists so humans can later agree,
// fix, or reject specific agent changes without gating the initial write.

export type AgentManifestEntryStatus = 'pending' | 'agreed' | 'fixed' | 'rejected';
export type AgentManifestEntryKind =
  | 'annotate'
  | 'comment'
  | 'todo'
  | 'rename-tag'
  | 'suggestion'
  | 'project-create'
  | 'project-update';
export type AgentReviewAction = 'agree' | 'fix' | 'reject' | 'apply' | 'dismiss';
export type SuggestedFreshness = FreshnessStatus | 'stale';

export interface AgentManifestTodoDraft {
  text: string;
  priority?: Priority;
  difficulty?: Difficulty;
  tags?: string[];
}

export interface AgentManifestProposal {
  title?: string;
  summary?: string;
  tags?: string[];
  featureId?: string;
  authorityLevel?: AuthorityLevel;
  fileStatus?: FileStatus;
  validity?: number;
  clarity?: number;
  completeness?: number;
  stability?: number;
  relatedFiles?: RelatedFileEntry[];
}

export interface AgentManifestAnnotateUndo {
  type: 'annotate';
  before: Partial<FileCanopy>;
  after: Partial<FileCanopy>;
}

export interface AgentManifestCommentUndo {
  type: 'comment';
  commentId: string;
  comment: Comment;
}

export interface AgentManifestTodoUndo {
  type: 'todo';
  todoId: string;
  todo: Todo;
}

/** Project-only execution packet fields that update_todo can replace or clear. */
export const TASK_PACKET_FIELDS = [
  'whyNow', 'acceptance', 'dependencies', 'milestoneId', 'owners', 'reviewers', 'openQuestions',
  'ownedPaths', 'excludedPaths', 'resources', 'residualRisks',
] as const;
export type TaskPacketField = (typeof TASK_PACKET_FIELDS)[number];

export type TodoUpdateFields = Partial<Pick<Todo,
  'text' | 'priority' | 'difficulty' | 'status' | 'tags' | 'completedAt' | 'brief' | 'checks'
> & Pick<Task, 'receipts' | TaskPacketField>>;

export interface AgentManifestTodoUpdateUndo {
  type: 'todo-update';
  todoId: string;
  todoCreatedAt: string;
  before: TodoUpdateFields;
  after: TodoUpdateFields;
}

export interface AgentManifestRenameTagUndo {
  type: 'rename-tag';
  oldTag: string;
  newTag: string;
  files: Array<{
    path: string;
    before?: string[];
    after?: string[];
  }>;
}

export interface AgentManifestSuggestionUndo {
  type: 'suggestion';
}

export interface AgentManifestProjectCreateUndo {
  type: 'project-create';
  projectId: string;
  project: Project;
}

export interface AgentManifestProjectUpdateUndo {
  type: 'project-update';
  projectId: string;
  before: Partial<Project>;
  after: Partial<Project>;
}

export type AgentManifestUndo =
  | AgentManifestAnnotateUndo
  | AgentManifestCommentUndo
  | AgentManifestTodoUndo
  | AgentManifestTodoUpdateUndo
  | AgentManifestRenameTagUndo
  | AgentManifestSuggestionUndo
  | AgentManifestProjectCreateUndo
  | AgentManifestProjectUpdateUndo;

export interface AgentManifestEntry {
  id: string;
  // Exactly one subject is normally present. `file` stays optional so a
  // project-owned TODO or project edit does not need a fabricated file path.
  file?: string;
  projectId?: string;
  createdAt: string;
  author: Author;
  status: AgentManifestEntryStatus;
  kind?: AgentManifestEntryKind;
  headline?: string;
  fields?: string[];
  applied?: boolean;
  canReject?: boolean;
  reviewedAt?: string;
  reviewer?: Author;
  reviewNote?: string;
  undo?: AgentManifestUndo;
  proposal?: AgentManifestProposal;
  stagedBase?: Partial<FileCanopy>;
  suggestedFreshness?: SuggestedFreshness;
  comment?: string;
  todo?: AgentManifestTodoDraft;
  followUps?: string[];
  rationale?: string;
}

/** Derived on read for the Activity table. Never written to the manifest. */
export interface ActivityEntry extends AgentManifestEntry {
  comparison?: {
    state: 'matches' | 'changed' | 'blocked' | 'unavailable' | 'duplicate';
    reason?: string;
  };
}

export interface AgentManifest {
  version: number;
  entries: AgentManifestEntry[];
}

export interface StagedSuggestionPreview {
  token: string;
  changes: Array<{ field: string; before: unknown; after: unknown }>;
  canApply: boolean;
  reason?: string;
}

// ---- API response types ----

export interface TreeNode {
  id: string;
  name: string;
  path: string;
  isFolder: boolean;
  children?: TreeNode[];
}

export type ViewMode = 'explorer' | 'table' | 'projects' | 'analytics' | 'graph';

// File kind auto-detection from extension
export type FileKind = 'module' | 'doc' | 'config' | 'test' | 'asset' | 'data' | 'unknown';

export const EXTENSION_KIND_MAP: Record<string, FileKind> = {
  // Modules
  '.py': 'module',
  '.ts': 'module',
  '.tsx': 'module',
  '.js': 'module',
  '.jsx': 'module',
  '.go': 'module',
  '.rs': 'module',
  '.c': 'module',
  '.cpp': 'module',
  '.h': 'module',
  '.hpp': 'module',
  '.java': 'module',
  '.kt': 'module',
  '.swift': 'module',
  '.rb': 'module',
  '.php': 'module',
  '.cs': 'module',
  '.scala': 'module',
  '.lua': 'module',
  '.zig': 'module',
  '.ex': 'module',
  '.exs': 'module',
  '.sh': 'module',
  '.bash': 'module',
  // Docs
  '.md': 'doc',
  '.rst': 'doc',
  '.txt': 'doc',
  '.adoc': 'doc',
  // Config
  '.json': 'config',
  '.yaml': 'config',
  '.yml': 'config',
  '.toml': 'config',
  '.ini': 'config',
  '.cfg': 'config',
  '.env': 'config',
  // Assets
  '.css': 'asset',
  '.scss': 'asset',
  '.less': 'asset',
  '.html': 'asset',
  '.svg': 'asset',
  '.png': 'asset',
  '.jpg': 'asset',
  '.gif': 'asset',
  '.webp': 'asset',
  '.woff2': 'asset',
  // Data
  '.csv': 'data',
  '.tsv': 'data',
  '.parquet': 'data',
  '.sql': 'data',
};
