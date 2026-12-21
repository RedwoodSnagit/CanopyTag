import fs from 'fs';
import path from 'path';
import { parseArgs } from 'util';
import Fastify from 'fastify';
import { loadCanopyForWeb, readCanopy, readSettings, withCanopyMetadataLock, resolveCanopyDir, parseJsonFile } from './lib/canopy';
import { ensureProfileIgnored, readOrCreateProfile, resolveProfilePath } from './lib/profile';
import { acceptsApiRequest, networkExposureWarning, resolveServerHost } from './lib/network';
import { snakeToCamel } from '../shared/case-transform';
import type { Canopy, RepoIndexItem, CanopySettings, CanopyProfile } from '../shared/types';

import { treeRoutes } from './routes/tree';
import { fileRoutes } from './routes/file';
import { indexRoutes } from './routes/index';
import { todoRoutes } from './routes/todo';
import { commentRoutes } from './routes/comment';
import { featuresRoutes } from './routes/features';
import { rescanRoutes } from './routes/rescan';
import { tagsRoutes } from './routes/tags';
import { agentNotesRoutes } from './routes/agent-notes';
import { directoryRoutes } from './routes/directory';
import { settingsRoutes } from './routes/settings';
import { archiveRoutes } from './routes/archive';
import { configRoutes } from './routes/config';
import { analyticsRoutes } from './routes/analytics.js';
import { manifestRoutes } from './routes/manifest.js';
import { profileRoutes } from './routes/profile.js';
import { projectsRoutes } from './routes/projects.js';

// ---- Type augmentation for Fastify decorator ----

interface ServerState {
  repoRoot: string;
  /** Absolute path to the bundled demo workspace. Never changes after bootstrap. */
  demoRoot: string;
  canopyPath: string;
  canopy: Canopy;
  repoIndex: Map<string, RepoIndexItem>;
  tags: string[];
  settings: CanopySettings;
  settingsPath: string;
  profile: CanopyProfile;
  profilePath: string;
  archivePath: string;
  analyticsPath: string;
}

declare module 'fastify' {
  interface FastifyContextConfig {
    metadataWrite?: boolean;
  }

  interface FastifyInstance {
    serverState: ServerState;
  }
}

// ---- CLI args ----

const { values: args } = parseArgs({
  options: {
    repo: { type: 'string', short: 'r' },
    port: { type: 'string', short: 'p' },
    host: { type: 'string', short: 'H' },
  },
  strict: false,
});

// ---- Bootstrap ----

const serverDir = import.meta.dirname;

// serverDir is src/backend — go up 2 levels to reach the CanopyTag project root.
// The demo workspace ships inside the package, so it resolves identically whether
// CanopyTag runs from its own checkout or as an installed dependency. Resolved
// unconditionally so /api/config/demo can switch back to it at runtime.
const canopyTagRoot = path.resolve(serverDir, '../..');
const demoRoot = path.join(canopyTagRoot, 'demo');

// Resolve repo root: CLI arg > env var > default
const explicitRoot = (typeof args.repo === 'string' ? args.repo : undefined)
  ?? process.env.REPO_ROOT;

let repoRoot: string;
if (explicitRoot) {
  repoRoot = explicitRoot;
} else {
  const canopyTagPkg = path.join(canopyTagRoot, 'package.json');
  let isCanopyTagInstall = false;
  try {
    const pkg = parseJsonFile(canopyTagPkg) as { name?: string };
    isCanopyTagInstall = pkg.name === 'canopytag';
  } catch {
    // Not a CanopyTag install
  }

  if (isCanopyTagInstall) {
    // Running from CanopyTag itself — use the bundled demo workspace
    repoRoot = demoRoot;
  } else {
    // Running as a dependency — default to the parent project root
    repoRoot = path.resolve(canopyTagRoot, '..');
  }
}

const canopyDir = resolveCanopyDir(repoRoot);
const canopyPath = path.join(canopyDir, 'canopy.json');
const settingsPath = path.join(canopyDir, 'settings.json');
const archivePath = path.join(canopyDir, 'canopy_archive.json');
const analyticsPath = path.join(canopyDir, '.analytics.json');
const settings = readSettings(settingsPath);

if (!fs.existsSync(canopyDir)) {
  fs.mkdirSync(canopyDir, { recursive: true });
  console.log(`[canopytag] Created ${canopyDir}`);
}

const profilePath = resolveProfilePath(repoRoot);
ensureProfileIgnored(repoRoot, profilePath);
const profile = readOrCreateProfile(profilePath, repoRoot);

console.log(`[canopytag] repoRoot  = ${repoRoot}`);
console.log(`[canopytag] canopy    = ${canopyPath}`);
console.log(`[canopytag] profile   = ${profilePath}`);

// Load canopy
const canopy = readCanopy(canopyPath);

// Load repo_index.json (optional — legacy enrichment from prior repo)
const repoIndex = new Map<string, RepoIndexItem>();
const indexPath = path.join(repoRoot, 'docs', '_meta', 'repo_index.json');
if (fs.existsSync(indexPath)) {
  const rawIndex = parseJsonFile(indexPath) as { items: unknown };
  const items = snakeToCamel(rawIndex.items) as RepoIndexItem[];
  for (const item of items) {
    repoIndex.set(item.path, item);
  }
  console.log(`[canopytag] Loaded ${repoIndex.size} items from repo_index.json (optional)`);
}

// Load tags — check <canopyDir>/tags.json first, then fall back to legacy tag_policy.json,
// then extract unique tags from existing canopy data
let tags: string[] = [];
const canopyTagsPath = path.join(canopyDir, 'tags.json');
const legacyTagPolicyPath = path.join(repoRoot, 'docs', 'tag_policy.json');

if (fs.existsSync(canopyTagsPath)) {
  const tagData = parseJsonFile(canopyTagsPath) as any;
  tags = Array.isArray(tagData) ? tagData : Object.keys(tagData.tags ?? tagData);
  console.log(`[canopytag] Loaded ${tags.length} tags from ${path.relative(repoRoot, canopyTagsPath)}`);
} else if (fs.existsSync(legacyTagPolicyPath)) {
  const tagPolicy = parseJsonFile(legacyTagPolicyPath) as any;
  tags = Object.keys(tagPolicy.tags);
  console.log(`[canopytag] Loaded ${tags.length} tags from tag_policy.json (legacy)`);
} else {
  // Extract unique tags from canopy data
  const tagSet = new Set<string>();
  for (const file of Object.values(canopy.files)) {
    for (const tag of file.tags ?? []) {
      tagSet.add(tag);
    }
  }
  tags = Array.from(tagSet).sort();
  console.log(`[canopytag] Extracted ${tags.length} tags from canopy data`);
}

// ---- Create server ----

const app = Fastify({ logger: false });

const HOST = resolveServerHost({ cliHost: args.host, envHost: process.env.CANOPYTAG_HOST });
app.addHook('onRequest', async (request, reply) => {
  reply.header('Cache-Control', 'no-store');
  const { host, origin, 'sec-fetch-site': site } = request.headers;
  if (!acceptsApiRequest(HOST, host, origin, typeof site === 'string' ? site : undefined)) {
    return reply.code(403).send({ error: 'Use the local CanopyTag app.' });
  }
});

// Decorate with shared state
app.decorate('serverState', {
  repoRoot,
  demoRoot,
  canopyPath,
  canopy,
  repoIndex,
  tags,
  settings,
  settingsPath,
  profile,
  profilePath,
  archivePath,
  analyticsPath,
} satisfies ServerState);

// CLI and MCP writes replace canopy.json outside this process. Refresh before
// reading or changing cached metadata so a later web edit sees those writes.
let loadedCanopyVersion: string | undefined;
function reloadCanopy(force = false) {
  const { canopyPath: currentPath } = app.serverState;
  const stat = fs.statSync(currentPath, { bigint: true, throwIfNoEntry: false });
  const version = `${currentPath}:${stat?.ino}:${stat?.size}:${stat?.mtimeNs}:${stat?.ctimeNs}`;
  if (!force && version === loadedCanopyVersion) return;
  app.serverState.canopy = loadCanopyForWeb(currentPath);
  loadedCanopyVersion = version;
}

app.addHook('preHandler', async request => {
  if (!request.routeOptions.config.metadataWrite
    && !request.routeOptions.url?.startsWith('/api/config')
    && (request.method === 'GET' || request.method === 'HEAD')) {
    reloadCanopy();
  }
});

// Canonical mutations are synchronous. Hold the same lock as CLI/MCP from the
// fresh read through the final write. Repo selection and Activity review lock
// their own transactions because they resolve their destination independently.
app.addHook('onRoute', route => {
  if (!route.config?.metadataWrite) return;
  const handler = route.handler;
  if (handler.constructor.name === 'AsyncFunction') {
    throw new Error(`Metadata writer must be synchronous: ${route.url}`);
  }
  route.handler = function (request, reply) {
    return withCanopyMetadataLock(app.serverState.canopyPath, () => {
      reloadCanopy(true);
      try {
        return handler.call(this, request, reply);
      } finally {
        loadedCanopyVersion = undefined;
      }
    });
  };
});

// Register routes
await app.register(treeRoutes);
await app.register(fileRoutes);
await app.register(indexRoutes);
await app.register(todoRoutes);
await app.register(commentRoutes);
await app.register(featuresRoutes);
await app.register(rescanRoutes);
await app.register(tagsRoutes);
await app.register(agentNotesRoutes);
await app.register(directoryRoutes);
await app.register(settingsRoutes);
await app.register(archiveRoutes);
await app.register(configRoutes);
await app.register(analyticsRoutes);
await app.register(manifestRoutes);
await app.register(profileRoutes);
await app.register(projectsRoutes);

// ---- Startup archive sweep ----

app.serverState.canopy = withCanopyMetadataLock(canopyPath, () =>
  loadCanopyForWeb(canopyPath, settings.archiveRetention));

// ---- Start ----

const PORT = Number(typeof args.port === 'string' ? args.port : '') || 3100;
try {
  const exposureWarning = networkExposureWarning(HOST);
  if (exposureWarning) console.warn(exposureWarning);
  await app.listen({ port: PORT, host: HOST });
  console.log(`[canopytag] Server listening on http://${HOST}:${PORT}`);
} catch (err) {
  console.error('[canopytag] Failed to start:', err);
  process.exit(1);
}
