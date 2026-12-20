import { assess, type AssessmentTarget } from '../../shared/assessment.js';
import { normalizeRelation, type Canopy, type WorkClaim } from '../../shared/types.js';
import { listWorkClaims, readActiveWork, resolveActiveWorkPath } from './active-work.js';
import { getLastModifiedBatch } from './git-info.js';

// Limit Git work to the selected card and its closest links. Health never
// calls this per-file reader or spawns a Git process for the entire map.
export function readAssessment(canopy: Canopy, target: AssessmentTarget, root: string) {
  const { file } = target;
  const card = file && Object.hasOwn(canopy.files, file) ? canopy.files[file] : undefined;
  const paths = new Set<string>();
  if (file && card?.lastReviewed) {
    paths.add(file);
    for (const link of (card.relatedFiles ?? []).map(normalizeRelation)) {
      if ((link.closeness ?? 3) >= 4) paths.add(link.path);
    }
  }
  const dates = getLastModifiedBatch(root, [...paths].slice(0, 12));
  let claims: WorkClaim[] = [];
  let claimsUnavailable = false;
  try {
    claims = listWorkClaims(readActiveWork(resolveActiveWorkPath(root)));
  } catch {
    claimsUnavailable = true;
  }
  const result = assess(canopy, target, { dates, claims, claimsUnavailable });
  if (paths.size > dates.size) result.items.push({
    section: 'scope', label: 'Partial Git history', source: file!,
    text: `Dates available for ${dates.size} of ${paths.size} paths. At most 12 are checked.`,
  });
  return result;
}
