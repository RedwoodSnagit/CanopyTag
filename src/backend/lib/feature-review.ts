import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { parseMetadataJson } from './metadata-json.js';
import type { FeatureReviewData, ReviewFile } from '../../shared/feature-review.js';

const text = z.string().trim().min(1);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
export const reviewSource = z.object({
  guide: text, evidenceRoot: text, owner: text, guideSha256: sha256.optional(),
}).strict();
type Source = z.infer<typeof reviewSource>;
// The source owns all labels, units and colors. No arbitrary markup, CSS or URLs.
const chart = z.object({
  label: text, caption: text.optional(),
  bars: z.array(z.object({
    value: z.number().finite().nonnegative(), label: text, detail: text.optional(),
    color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  }).strict()).min(1),
}).strict();
const guideSchema = z.object({
  name: text, owner: text, group: text, summary: text, hold: text.optional(), holdEvidence: text.optional(), reference: text,
  referenceSha256: sha256.optional(),
  updates: z.array(z.object({ reference: text, sha256 }).strict()).default([]),
  files: z.record(text, z.object({ path: text, title: text, detail: text, marker: text })).default({}),
  previews: z.array(z.object({ name: text, path: text, hash: sha256 })).default([]),
  steps: z.array(z.object({
    name: text, title: text, status: text, by: text, summary: text, action: text, prompt: text, note: text,
    evidence: z.array(text).min(1), section: text, files: z.array(text).default([]), linkTitle: text.optional(), impact: text.optional(),
    tasks: z.array(z.object({ scope: text, id: text, title: text })).default([]),
    links: z.array(z.tuple([text, text])).default([]), limit: text.optional(),
    showPreviews: z.boolean().optional(), chart: chart.optional(),
  })).min(1),
});

export function bounded(root: string, relative: string, suffix: RegExp, limit: number) {
  if (!path.isAbsolute(root) || !suffix.test(relative) || /(^|\/)\.\.?(\/|$)|[\\:]/.test(relative) || path.isAbsolute(relative)) {
    throw new Error('Invalid feature reference');
  }
  const base = fs.realpathSync(root);
  const resolved = fs.realpathSync(path.join(base, relative));
  const stat = fs.statSync(resolved);
  if (path.relative(base, resolved).split(path.sep).join('/') !== relative || !stat.isFile() || stat.size > limit) {
    throw new Error('Unavailable feature reference');
  }
  return fs.readFileSync(resolved);
}

function guide(source: Source) {
  const raw = fs.readFileSync(source.guide);
  if (source.guideSha256 && digest(raw) !== source.guideSha256) throw new Error('Review guide changed');
  const data = guideSchema.parse(parseMetadataJson(raw.toString('utf8'), 'review guide'));
  if (Boolean(data.hold) !== Boolean(data.holdEvidence)) throw new Error('Incomplete hold');
  if (data.owner !== source.owner) throw new Error('Review owner mismatch');
  return data;
}

// Only approved PNGs with the exact reviewed bytes may be read. No caller-supplied path.
function readPreview(source: Source, image: { path: string; hash: string }) {
  const bytes = bounded(source.evidenceRoot, image.path, /\.png$/i, 4_000_000);
  if (bytes.subarray(0,8).toString('hex') !== '89504e470d0a1a0a' ||
      digest(bytes) !== image.hash) throw new Error('Preview changed');
  return bytes;
}

export function previewBytes(source: Source, index: number) {
  const image = guide(source).previews[index];
  if (!image) throw new Error('Unknown preview');
  return readPreview(source, image);
}

export function readFeature(source: Source, root: string): FeatureReviewData {
  const { files: references, steps, previews, holdEvidence, hold, referenceSha256, updates, ...info } = guide(source);
  const files: Record<string, ReviewFile> = Object.create(null);
  const lines = new Map<string, string[]>();
  for (const [key, { marker, ...file }] of Object.entries(references)) {
    files[key] = file;
    try {
      const code = bounded(root, file.path, /\.[jt]sx?$/, 1_000_000).toString('utf8').split(/\r?\n/);
      lines.set(key, code);
      const i = code.findIndex(line => line.includes(marker));
      if (i >= 0) files[key].line = i + 1;
    } catch { /* Keep the reference visible, without a verified location. */ }
  }
  const normalize = (value: string) => value.replace(/\s+/g, ' ');
  let evidence = '';
  let referenceState: FeatureReviewData['referenceState'] = 'unavailable';
  try {
    const bytes = bounded(source.evidenceRoot, info.reference, /\.md$/, 1_000_000);
    evidence = bytes.toString('utf8');
    // Matching quotes alone cannot detect a later reversal elsewhere in the document.
    referenceState = !referenceSha256 ? 'unverified' :
      digest(bytes) === referenceSha256 ? 'matched' : 'changed';
    for (const update of updates) {
      const updateBytes = bounded(source.evidenceRoot, update.reference, /\.md$/, 1_000_000);
      if (digest(updateBytes) !== update.sha256) referenceState = 'changed';
    }
  } catch { referenceState = 'unavailable'; }
  const matched = referenceState === 'matched';
  return { ...info, files, referenceState, updates: updates.map(u => u.reference),
    hold: !holdEvidence ? undefined : matched && normalize(evidence).includes(normalize(holdEvidence)) ? hold : 'Recheck work hold',
    previews: previews.map(image => {
      try { readPreview(source, image); return { name: image.name, available: true }; }
      catch { return { name: image.name, available: false }; }
    }),
    steps: steps.map(({ links, ...step }) => {
      if (!step.files.every(k => files[k])) throw new Error('Unknown file');
      const sections = evidence.split(/^## /m).slice(1).filter(s => s.split(/\r?\n/)[0] === step.section);
      const section = sections.length === 1 ? sections[0] : undefined;
      return { ...step, current: matched && !!section && step.evidence.every(q => normalize(section).includes(normalize(q))),
        links: links.map(([from,to]) => {
          if (!files[from] || !files[to]) throw new Error('Unknown relationship');
          // A precise relative module reference is evidence of a connection, not runtime adoption.
          const target = files[to].path.replace(/\.[jt]sx?$/, '');
          const i = lines.get(from)?.findIndex(line => {
            const specifier = line.match(/\bfrom\s+['"](\.[^'"]+)['"]/);
            return !!specifier && path.posix.join(path.posix.dirname(files[from].path), specifier[1]) === target;
          });
          return { from, to, line: i !== undefined && i >= 0 ? i + 1 : undefined };
        }),
      };
    }),
  };
}
