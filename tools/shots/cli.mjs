#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { checkout, openStore, revision, subjectName } from './store.mjs';

const help = `shots — local screenshot reviews

  shots capture --subject NAME --label LABEL [--url URL | --file image.png]
                [--viewport desktop|mobile|WIDTHxHEIGHT] [--wait-for SELECTOR]
                [--full-page] [--note TEXT] [--review]
  shots list [NAME]
  shots gallery NAME
  shots keep ID --reason TEXT
  shots finish NAME
  shots clean [--subject NAME] [--dry-run | --apply]

All commands accept --repo PATH and --json. Use a short subject like dashboard.
Reviews live in ~/Projects/Screenshots/Reviews/<project>/<subject>/.
Run the workspace's Refresh list.cmd to update the shared list when installed.
Capture opens a fresh Chromium page at --url, SHOTS_URL or http://localhost:5180.
--file copies an existing PNG. Original files are never managed.
Temporary shots expire after 48 hours. A gallery opens a review of that subject.
Finish it to start the 14-day timer. Kept shots never expire.
Clean previews by default. Only --apply removes expired, unchanged files.`;

const string = { type: 'string' };
const flag = { type: 'boolean' };
const commands = {
  capture: {
    subject: string, label: string, note: string, review: flag, url: string, file: string,
    viewport: string, 'full-page': flag, 'wait-for': string,
  },
  list: {},
  gallery: {},
  finish: {},
  keep: { reason: string },
  clean: { subject: string, 'dry-run': flag, apply: flag },
};

function required(value, name) {
  if (!value?.trim()) throw new Error(`Expected ${name}`);
  return value.trim();
}

function viewport(value = 'desktop') {
  if (value === 'desktop') return { width: 1440, height: 900 };
  if (value === 'mobile') return { width: 390, height: 844 };
  const match = /^([1-9]\d{0,3})x([1-9]\d{0,3})$/.exec(value);
  if (!match) throw new Error('Use desktop, mobile or WIDTHxHEIGHT, for example 1024x768');
  return { width: Number(match[1]), height: Number(match[2]) };
}

async function capture(options, root) {
  const fields = {
    subject: required(options.subject, '--subject'), label: required(options.label, '--label'),
    note: options.note ?? '', review: options.review,
  };
  if (options.file !== undefined) {
    if (['url', 'viewport', 'full-page', 'wait-for'].some(key => options[key] !== undefined)) {
      throw new Error('Browser options cannot be used with --file');
    }
    return { ...fields, png: readFileSync(options.file), source: 'import', revision: null };
  }

  const target = new URL(options.url ?? process.env.SHOTS_URL ?? 'http://localhost:5180');
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
    throw new Error('Use an HTTP(S) URL without credentials');
  }
  const size = viewport(options.viewport);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: size });
    const response = await page.goto(target.href, { waitUntil: 'load' });
    if (!response?.ok()) throw new Error(`Navigation failed (HTTP ${response?.status() ?? 'unknown'})`);
    if (options['wait-for']) await page.locator(options['wait-for']).first().waitFor({ state: 'visible' });
    const png = await page.screenshot({ fullPage: options['full-page'], animations: 'disabled' });
    return { ...fields, png, source: 'browser', revision: revision(root) };
  } finally {
    await browser.close();
  }
}

function print(item) {
  const context = item.kind === 'gallery'
    ? 'gallery' : `${item.label}  ${item.width}x${item.height}`;
  const detail = [item.state, item.expires_at, item.freshness, item.reason].filter(Boolean).join(' · ');
  console.log(`${item.id}  ${item.subject} / ${context}  ${detail}\n  ${item.path}`);
}

async function main([command, ...args]) {
  if (!command || ['help', '--help', '-h'].includes(command) || args.includes('--help')) {
    console.log(help);
    return;
  }
  if (!Object.hasOwn(commands, command)) throw new Error(`Unknown command ${command}. See shots --help`);
  const { positionals, values } = parseArgs({
    args, allowPositionals: true, options: { ...commands[command], repo: string, json: flag },
  });
  if (positionals.length > (['gallery', 'keep', 'finish', 'list'].includes(command) ? 1 : 0)) {
    throw new Error('Unexpected arguments. See shots --help');
  }
  const [name] = positionals;
  const subject = command === 'keep' ? undefined : values.subject ?? name;
  if (subject !== undefined && !subjectName.test(subject)) {
    throw new Error('Use 1–80 letters, digits, dots, underscores or hyphens, starting with a letter or digit');
  }
  if (values.repo !== undefined) required(values.repo, '--repo');
  const root = checkout(values.repo ?? process.cwd());
  const store = openStore(root);
  let result;
  switch (command) {
    case 'capture':
      result = store.capture(await capture(values, root));
      break;
    case 'list':
      result = store.list(name);
      break;
    case 'gallery':
      result = store.gallery(required(name, 'a subject'));
      break;
    case 'finish':
      result = store.finish(required(name, 'a subject'));
      break;
    case 'keep':
      result = store.keep(required(name, 'a shot ID'), required(values.reason, '--reason'));
      break;
    case 'clean': {
      if (values['dry-run'] && values.apply) throw new Error('Choose --dry-run or --apply');
      result = store.clean(values.apply === true, values.subject);
      if (result.skipped.length) process.exitCode = 1;
      break;
    }
  }
  if (values.json) return console.log(JSON.stringify(result, null, 2));
  if (['capture', 'gallery', 'keep', 'finish'].includes(command) || result?.applied) {
    console.log('Review files: ' + store.base + '/Reviews. Refresh the workspace list after changes.');
  }
  if (command === 'clean') {
    result.candidates.forEach(print);
    for (const item of result.skipped) console.error(`Skipped ${item.id}: ${item.error}`);
    const total = result.candidates.reduce((sum, item) => sum + item.bytes, 0);
    console.log(`${result.applied ? 'Removed' : 'Would remove'} ${result.candidates.length} file(s), ${total} bytes.`);
  } else if (Array.isArray(result)) {
    if (!result.length) console.log('No matching screenshots or galleries.');
    result.forEach(print);
  } else {
    print(result);
    if (command === 'gallery') console.log('Review open. Run shots finish with this subject when done.');
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error('shots:', error.message);
  process.exitCode = 1;
});
