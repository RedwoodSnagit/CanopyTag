import { randomBytes } from 'node:crypto';

export const TRACKABLE_RECORD_ID = /^[A-Z][A-Z0-9]*-(?:\d+|X[0-9A-F]{20})$/;
export const PROJECT_ID = /^PRJ-(?:\d+|X[0-9A-F]{20})$/;

/** Allocate independently of the branch and preserve the public kind prefix. */
export function createRecordId(kind: 'AM' | 'AR' | 'PRJ' | 'RC' | 'RT'): string {
  return `${kind}-X${randomBytes(10).toString('hex').toUpperCase()}`;
}
