import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMetadataJson, DuplicateMetadataKeyError } from '../lib/metadata-json';
import { parseCanopyText, readArchive, readCanopy } from '../lib/canopy';
import { readAgentManifest } from '../lib/agent-manifest';
import { handleAnnotate } from '../../mcp/tools/writes';

const duplicate = [
  '{"version":1,"files":{',
  '  "src/map.ts":{"todos":[{"id":"RT-1"}]},',
  '  "src/map.ts":{"summary":"A different contribution"}',
  '}}',
].join('\r\n');

describe('shared metadata with duplicate JSON keys', () => {
  it('reports the key and both lines when a text merge hides a file card', () => {
    expect(() => parseCanopyText(duplicate)).toThrow(
      'Duplicate JSON key "src/map.ts" in canopy.json at lines 2 and 3',
    );
    expect(() => parseCanopyText(duplicate)).not.toThrow('A different contribution');
  });

  it.each([
    '{"path":1,"\\u0070ath":2}',
    '{"a/b":1,"a\\/b":2}',
    '{"a\\"b":1,"a\\u0022b":2}',
    '{"":0,"":0}',
    '{"__proto__":{}, "__proto__":{}}',
    '{"outer":[{"a":1,"a":2}]}',
    '{"a":1, "inner":{"a":2}, "a":3}',
  ])('compares decoded keys in the same object only, including %s', (text) => {
    expect(() => parseMetadataJson(text, 'map')).toThrow(DuplicateMetadataKeyError);
  });

  it('keeps JSON grammar, escapes, exact case, BOM and independent array elements', () => {
    const obj = {
      A: 1,
      a: 2,
      rows: [{ id: 'A' }, { id: 'B' }],
      nested: { a: 3 },
      values: ['"a": {', '}', '\\\\', 'quote\\"', '😀', '\\u0061', '"'.repeat(1000)],
    };
    expect(parseMetadataJson('\uFEFF' + JSON.stringify(obj), 'map')).toEqual(obj);
    expect(parseMetadataJson('[true,null,[],{},1,"ok"]', 'list')).toEqual([true, null, [], {}, 1, 'ok']);
    expect(() => parseMetadataJson('{"a":', 'invalid')).toThrow(SyntaxError);
  });

  it('refuses to read or overwrite ambiguous on-disk data', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'metadata-keys-'));
    try {
      const dir = path.join(root, 'canopytag');
      fs.mkdirSync(dir);
      const c = path.join(dir, 'canopy.json'),
        m = path.join(dir, 'agent_manifest.json'),
        a = path.join(dir, 'canopy_archive.json');
      fs.writeFileSync(c, duplicate);
      expect(() => readCanopy(c)).toThrow(DuplicateMetadataKeyError);
      expect(() =>
        handleAnnotate(c, { file: 'src/map.ts', summary: 'proposed', agent_name: 'test' }),
      ).toThrow(DuplicateMetadataKeyError);
      expect(fs.readFileSync(c, 'utf8')).toBe(duplicate);
      expect(fs.existsSync(m)).toBe(false);
      fs.writeFileSync(m, '{"version":1,"entries":[],"entries":[]}');
      fs.writeFileSync(a, '{"items":[{"id":"A","id":"B"}]}');
      expect(() => readAgentManifest(m)).toThrow('Duplicate JSON key "entries"');
      expect(() => readArchive(a)).toThrow('Duplicate JSON key "id"');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
