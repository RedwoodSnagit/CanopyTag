import path from 'node:path';

export type Kind = 'file' | 'directory';
export const fold = (word: string) => word.normalize('NFC').toLowerCase();

// The extra acronym boundary is a diagnostic, not a promise of relevance.
// Preserve test/spec markers and version numbers. Only strip the final extension.
export function nameWords(name: string, kind: Kind): string[] {
  const ext = kind === 'file' ? path.posix.extname(name) : '';
  const stem = name.slice(0, name.length - ext.length).normalize('NFC');
  return fold(stem.replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2').replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2'))
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
}

export function relative(raw: string): string {
  const value = raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  if (value === '.') return '';
  if (!value || /^[a-z]:/i.test(value) || value.split('/').some((p) => !p || p === '..' || p === '.')) {
    throw new Error('Use a repository-relative path.');
  }
  return value;
}

export function display(value: string) {
  return /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)
    ? JSON.stringify(value).replace(
        /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
        (ch) => '\\u{' + ch.codePointAt(0)!.toString(16) + '}',
      )
    : value;
}
