import { randomBytes } from 'node:crypto';

/**
 * A full record ID: a kind prefix, then a legacy number or `X` and 10
 * uppercase hex characters (40 random bits). Short enough to type and quote,
 * and collisions stay unlikely at the size of one repository's record;
 * doctor and merge --preview still check for them. A shorter hex form is a
 * prefix, which reading commands may resolve but nothing stores.
 * doctor reports duplicate IDs of each kind, including Activity entries.
 */
export const RECORD_ID_BODY = '(?:\\d+|X[0-9A-F]{10})';
export const TRACKABLE_RECORD_ID = new RegExp(`^[A-Z][A-Z0-9]*-${RECORD_ID_BODY}$`);
export const PROJECT_ID = /^PRJ-(?:\d+|X[0-9A-F]{10})$/;

/**
 * The earlier 20-character X form, which records made before the 10-character
 * rule may still hold. Group 1 is its 10-character form: the same kind, `X`
 * and the first 10 hex characters. It is not a valid ID; doctor names the
 * 10-character form to rename it to.
 */
export const LEGACY_LONG_X_ID = /^([A-Z][A-Z0-9]*-X[0-9A-F]{10})[0-9A-F]{10}$/;

/** Allocate independently of the branch and preserve the public kind prefix. */
export function createRecordId(kind: 'AM' | 'AR' | 'PRJ' | 'RC' | 'RT'): string {
  return `${kind}-X${randomBytes(5).toString('hex').toUpperCase()}`;
}
