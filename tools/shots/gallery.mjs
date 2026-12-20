import { readFileSync } from 'node:fs';

const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const size = shot => `${shot.width} × ${shot.height}`;
const time = iso => new Date(iso).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
}) + ' UTC';

function card(shot) {
  const label = escape(shot.label);
  const commit = shot.revision ? escape(shot.revision.head.slice(0, 8)) : 'No revision';
  const id = escape(shot.id);
  const keep = shot.state === 'kept'
    ? `<span class="kept" title="${escape(shot.reason)}">✓ Kept</span>`
    : `<button class="copy" data-command="shots keep ${id} --reason &quot;Selected in review&quot;">
        Copy keep command</button>`;
  return `<article>
    <div class="caption">
      <h3>${label}</h3>
      <span>${shot.source === 'import' ? 'Imported ' : ''}${time(shot.created_at)}</span>
    </div>
    <button class="preview" aria-label="Enlarge ${label}">
      <img src="data:image/png;base64,${shot.data}" alt="${label}" loading="lazy">
    </button>
    ${shot.note ? `<p>${escape(shot.note)}</p>` : ''}
    <footer>
      <div class="meta"><code>${commit}</code> · ${escape(shot.freshness)}</div>
      <div class="actions">
        <button class="save" data-file="${id}.png">Save PNG</button>${keep}
      </div>
    </footer>
  </article>`;
}

// Everything in the report works over file://. No repository paths, source URLs,
// remote fonts, or live connections to the local store travel with this file.
export function renderGallery(subject, shots) {
  const css = readFileSync(new URL('./gallery.css', import.meta.url), 'utf8');
  const title = escape(subject);
  const groups = new Map();
  for (const shot of shots) {
    const key = size(shot);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(shot);
  }
  const sections = [...groups].map(([key, items]) => `
    <section data-size="${escape(key)}">
      <h2>${escape(key)} <span>px</span></h2>
      <div class="grid">${items.map(card).join('')}</div>
    </section>`);
  const filters = groups.size === 1 ? '' : `<nav aria-label="Filter by image size">
    <button aria-pressed="true" data-filter="">All sizes</button>
    ${[...groups.keys()].map(key => `<button aria-pressed="false" data-filter="${escape(key)}">${escape(key)}</button>`).join('')}
  </nav>`;
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${title} · Shots</title><style>${css}</style></head>
<body>
<header><div class="wrap">
  <div class="brand"><svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
    <path d="M3 7v15a3 3 0 0 0 3 3h15" fill="none" stroke="currentColor" stroke-width="2.5"/>
    <rect x="7" y="2" width="20" height="19" rx="4" fill="currentColor"/>
    <circle cx="17" cy="11.5" r="5" fill="white"/></svg>
    Shots <span>Local review</span></div>
  <button class="copy" data-command="shots finish ${title}">Copy finish command</button>
</div></header>
<main class="wrap">
  <div class="intro">
    <div><h1>${title}</h1>
    <div class="meta">${shots.length} screenshot${shots.length === 1 ? '' : 's'} · ${time(new Date())}</div></div>
    ${filters}
  </div>
  <details><summary>How do I keep a screenshot?</summary>
    <p>Copy its keep command and run it in the original checkout. You can edit the reason first.
    Save PNG downloads a separate copy. This offline report shows the status when it was generated.</p>
    <p>When everyone is done, run the finish command for this subject. After 14 days, cleanup can
    remove the finished galleries and any shots you haven’t kept.</p>
  </details>
  ${sections.join('')}
</main>
<dialog aria-label="Full-size screenshot"><button autofocus>Close ×</button><img alt=""></dialog>
<div id="notice" role="status"></div>
<script>
const modal = document.querySelector('dialog');
modal.querySelector('button').onclick = () => modal.close();
for (const button of document.querySelectorAll('[data-filter]')) {
  button.onclick = () => {
    document.querySelectorAll('[data-filter]').forEach(el => el.setAttribute('aria-pressed', String(el === button)));
    document.querySelectorAll('section').forEach(el => {
      el.hidden = Boolean(button.dataset.filter && button.dataset.filter !== el.dataset.size);
    });
  };
}
for (const article of document.querySelectorAll('article')) {
  const img = article.querySelector('img');
  article.querySelector('.preview').onclick = () => {
    const full = modal.querySelector('img');
    full.src = img.src;
    full.alt = img.alt;
    modal.showModal();
    modal.scrollTo(0, 0);
  };
  article.querySelector('.save').onclick = event => {
    const link = document.createElement('a');
    link.href = img.src;
    link.download = event.target.dataset.file;
    link.click();
  };
}
const notice = document.getElementById('notice');
let timer;
for (const button of document.querySelectorAll('[data-command]')) {
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.command);
      notice.textContent = 'Command copied. Run it in the original checkout.';
      clearTimeout(timer);
      timer = setTimeout(() => notice.textContent = '', 4500);
    } catch {
      window.prompt('Run this command in the original checkout', button.dataset.command);
    }
  };
}
</script></body></html>`;
}
