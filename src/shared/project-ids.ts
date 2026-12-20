import type { Canopy, Project } from './types.js';

export const PROJECT_ID = /^PRJ-(?:\d+|X[0-9A-F]{10})$/;

/** Names are for interactive lookup. Only exact stored IDs can appear in a receipt. */
export function projectResolver(canopy: Canopy) {
  const index = new Map<string, string>();
  for (const [key, project] of Object.entries(canopy.projects ?? {})) {
    const aliases = project.aliases ?? [];
    if (!Array.isArray(aliases) || aliases.some(id => typeof id !== 'string' || !PROJECT_ID.test(id))) {
      throw new Error('Invalid project aliases on ' + key);
    }
    for (const name of [key, ...(key === project.id ? [] : [project.id]), ...aliases]) {
      if (typeof name !== 'string' || !name.trim() || index.has(name)) {
        throw new Error('Missing or ambiguous project ID or alias: ' + name);
      }
      index.set(name, key);
    }
  }
  return (ref: string) => index.get(ref) ?? ref;
}

export function exactProjects(canopy: Canopy, ref: string): [string, Project][] {
  const id = projectResolver(canopy)(ref);
  return Object.entries(canopy.projects ?? {}).filter(([key, project]) =>
    key === id || project.name.toLowerCase() === ref.toLowerCase());
}
