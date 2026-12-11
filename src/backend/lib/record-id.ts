import { randomBytes } from 'node:crypto';

/**
 * A full record ID: a kind prefix, then a legacy number or `X` and 10
 * uppercase hex characters (40 random bits). Short enough to type and quote,
 * and collisions stay unlikely at the size of one repository's record;
 * doctor and merge --preview still check for them. A shorter hex form is a
 * prefix, which reading commands may resolve but nothing stores.
 */
export const TRACKABLE_RECORD_ID = /^[A-Z][A-Z0-9]*-(?:\d+|X[0-9A-F]{10})$/;
export const PROJECT_ID = /^PRJ-(?:\d+|X[0-9A-F]{10})$/;

/** Allocate independently of the branch and preserve the public kind prefix. */
export function createRecordId(kind: 'AM' | 'AR' | 'PRJ' | 'RC' | 'RT'): string {
  return `${kind}-X${randomBytes(5).toString('hex').toUpperCase()}`;
}
