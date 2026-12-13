import type { MergedFileRecord, RelationType } from '../../shared/types';

export interface ResponsibilityLink {
  path: string;
  relation?: RelationType;
  direction: 'outgoing' | 'incoming';
}

export function buildResponsibilityIndex(index: MergedFileRecord[]) {
  const files = [...index].sort((left, right) => left.path.localeCompare(right.path));
  const filesByPath = new Map(files.map(file => [file.path, file]));
  const branchesByTag = new Map<string, { tag: string; files: MergedFileRecord[] }>();
  const links = new Map<string, Map<string, ResponsibilityLink>>();

  function addLink(source: string, link: ResponsibilityLink) {
    const key = JSON.stringify([link.path, link.relation, link.direction]);
    const existing = links.get(source);
    if (existing) {
      existing.set(key, link);
    } else {
      links.set(source, new Map([[key, link]]));
    }
  }

  for (const file of filesByPath.values()) {
    const seenTags = new Set<string>();
    for (const rawTag of file.tags) {
      if (typeof rawTag !== 'string') continue;
      const tag = rawTag.trim();
      const key = tag.toLowerCase();
      if (!key || seenTags.has(key)) continue;
      seenTags.add(key);

      const branch = branchesByTag.get(key);
      if (branch) {
        branch.files.push(file);
      } else {
        branchesByTag.set(key, { tag, files: [file] });
      }
    }

    for (const related of file.relatedFiles) {
      if (typeof related?.path !== 'string' || !related.path.trim() || related.path === file.path) continue;
      addLink(file.path, { path: related.path, relation: related.relation, direction: 'outgoing' });
      if (filesByPath.has(related.path)) {
        addLink(related.path, { path: file.path, relation: related.relation, direction: 'incoming' });
      }
    }
  }

  const branches = [...branchesByTag.values()].sort((left, right) => left.tag.localeCompare(right.tag));
  const linksByPath = new Map([...links].map(([path, entries]) => [path, [...entries.values()].sort((left, right) =>
    left.path.localeCompare(right.path)
    || left.direction.localeCompare(right.direction)
    || (left.relation ?? '').localeCompare(right.relation ?? ''),
  )]));

  return { branches, filesByPath, linksByPath };
}
