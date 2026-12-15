import fs from 'node:fs';
import path from 'node:path';

export class DuplicateMetadataKeyError extends SyntaxError {}

function lineAt(text: string, offset: number) {
  return text.slice(0, offset).split(/\r\n?|\n/).length;
}

/**
 * JSON.parse validates the grammar, but silently drops earlier values for a
 * repeated key before a reviver can see them. Scan the same validated text
 * for member names, with one independent key table per open object.
 */
export function parseMetadataJson(input: string, label: string): unknown {
  const text = input.replace(/^\uFEFF/, '');
  const parsed: unknown = JSON.parse(text);
  const fields: Map<string, number>[] = [];
  const token = /[{}"]/g;
  const endOrEscape = /["\\]/g;
  let match: RegExpExecArray | null;
  while ((match = token.exec(text))) {
    if (match[0] === '{') {
      fields.push(new Map());
      continue;
    }
    if (match[0] === '}') {
      fields.pop();
      continue;
    }

    // A string is a key only if the next non-whitespace character is a colon.
    // Skip escaped characters, including quotes, without decoding string values.
    const start = match.index;
    endOrEscape.lastIndex = start + 1;
    let escaped = false;
    while (endOrEscape.exec(text)![0] === '\\') {
      escaped = true;
      endOrEscape.lastIndex++;
    }
    const end = endOrEscape.lastIndex;
    token.lastIndex = end;
    let i = end;
    while (text.charCodeAt(i) <= 32) i++;
    if (text[i] !== ':') continue;

    const key: string = escaped ? JSON.parse(text.slice(start, end)) : text.slice(start + 1, end - 1);
    const names = fields[fields.length - 1];
    const first = names.get(key);
    if (first !== undefined) {
      const display = JSON.stringify(key).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
        ch => '\\u{' + ch.codePointAt(0)!.toString(16) + '}');
      throw new DuplicateMetadataKeyError(
        'Duplicate JSON key ' + display + ' in ' + label + ' at lines ' + lineAt(text, first)
        + ' and ' + lineAt(text, start) + '. Reconcile both values before editing this file.',
      );
    }
    names.set(key, start);
  }
  return parsed;
}

export function readMetadataFile(file: string): unknown {
  return parseMetadataJson(fs.readFileSync(file, 'utf8'), path.basename(file));
}
