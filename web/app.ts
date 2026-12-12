import { check, compile, latexSource, local, optionKeys, packageFiles, pause, valuesOf, type Image, type Options } from './tex.ts';
import { pdfToSvg } from './svg.ts';

declare const PATTERNS: Record<string, [figures: string[], extras: string[]]>; // set by build.sh
const STYLES = Object.keys(PATTERNS);

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const form = $<HTMLFormElement>('form');
const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
const preview = $<HTMLImageElement>('#preview');
const stage = $('#stage');
const status = $('#status');

let keys: string[] = [];
let image: Image | undefined;
let waiting: boolean | undefined; // undefined: idle, true: the state has changed since
let timer = 0;
const texts = new Map<string, Promise<string>>();
const results = new Map<string, Uint8Array<ArrayBuffer>>();

const options = (): Options => ({
  ...Object.fromEntries([...new FormData(form)].filter(([, value]) => typeof value === 'string')),
  auto: field('auto').checked ? '' : 'off',
});

// the hash holds all fields but the image
function saveState(o: Options) {
  const state = Object.entries(o).filter(([, value]) => value);
  history.replaceState(null, '', '#' + new URLSearchParams(state));
}

function loadState() {
  for (const [name, value] of new URLSearchParams(location.hash.slice(1))) {
    const input = field(name);
    if (!input || input.type === 'file') continue;
    const before = input.value;
    if (input.type === 'checkbox') input.checked = value !== 'off';
    else input.value = value;
    if (!input.value && value) input.value = before;
  }
}

// comments and indentation are of no use to TeX
const load = (name: string) => texts.get(name) ?? texts.set(name, fetch('tex/' + name).then(async (response) => {
  if (!response.ok) throw new Error(`Cannot load ${name}.`);
  return (await response.text()).replace(/^[ \t]+/gm, '').replace(/^%.*\n/gm, '');
})).get(name)!;

function refresh(event?: Event) {
  for (const part of document.querySelectorAll<HTMLFieldSetElement>('[data-for]'))
    part.hidden = part.disabled = part.dataset.for === 'image' ? !image : part.dataset.for !== field('colors').value;
  showPatterns(field('style').value);
  readPatterns();
  const o = options();
  $('#source').textContent = latexSource(o, image);
  saveState(o);
  clearTimeout(timer);
  if (!o.auto) timer = window.setTimeout(run, (event?.target as HTMLInputElement)?.matches?.('textarea, [type=number], [name=more]') ? 300 : 30);
}

// the patterns of the style with a switch for each; the fields hold those that are off, * for all
let shown: string | undefined;
function showPatterns(style: string) {
  if (shown === style) return;
  if (shown !== undefined) field('nofigures').value = field('noextras').value = '';
  shown = style;
  const box = (kind: string, icon: boolean) => (name: string) => {
    const off = field(kind).value.split(',');
    return `<label title="${name}"><input type="checkbox" value="${name}" data-kind="${kind}"${off.includes(name) || off[0] === '*' ? '' : ' checked'}>` +
      `${icon ? `<img src="thumbs/${style}-${name}.png" alt="" loading="lazy">` : ''}${name}</label>`;
  };
  const [figures, extras] = PATTERNS[style];
  $('#patterns').hidden = !figures.length && !extras.length;
  $('#hint').hidden = !$('#patterns').hidden;
  $('#patterns section').innerHTML = `<div>${figures.map(box('nofigures', true)).join('')}</div>${extras.length ? `<h3>Decorations</h3><div class="extras">${extras.map(box('noextras', false)).join('')}</div>` : ''}`;
}

function readPatterns() {
  let off = 0, all = 0;
  for (const kind of ['nofigures', 'noextras']) {
    const boxes = [...document.querySelectorAll<HTMLInputElement>(`[data-kind=${kind}]`)], without = boxes.filter((box) => !box.checked);
    field(kind).value = without.length && without.length === boxes.length ? '*' : without.map((box) => box.value).join(',');
    off += without.length;
    all += boxes.length;
  }
  $('#patterns summary').textContent = `Patterns of ${shown}: ${all - off} of ${all} on`;
}

// completes the option or the value after the last comma
const menu = $('#keys');
let chosen = -1;
function suggest(open = true) {
  const input = field('more');
  const [, before, key, value] = /^(.*?)([^,{}=]*)(=[^,{}]*)?$/s.exec(input.value)!;
  const typed = (value?.slice(1) ?? key).trim().toLowerCase();
  const all = value === undefined ? keys : valuesOf(key.trim(), STYLES);
  const found = all.filter((text) => text.includes(typed) && text !== typed).sort((a, b) => +b.startsWith(typed) - +a.startsWith(typed));
  const start = before + key.match(/^\s*/)![0] + (value === undefined ? '' : `${key.trim()}=`);
  menu.replaceChildren(...found.map((text) => {
    const item = document.createElement('li');
    item.role = 'option';
    const at = text.indexOf(typed), mark = document.createElement('b');
    mark.textContent = typed;
    item.append(text.slice(0, at), mark, text.slice(at + typed.length));
    item.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      input.value = start + text + (value === undefined ? '=' : '');
      refresh();
      suggest();
    });
    return item;
  }));
  chosen = -1;
  menu.hidden = !open || !found.length;
  input.ariaExpanded = String(!menu.hidden);
}
field('more').addEventListener('input', () => suggest());
field('more').addEventListener('focus', () => suggest());
field('more').addEventListener('blur', () => suggest(false));
field('more').addEventListener('keydown', (event) => {
  const items = [...menu.children] as HTMLElement[];
  if (event.key === 'Escape') return suggest(false);
  if (menu.hidden) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') chosen = (chosen + (event.key === 'ArrowDown' ? 1 : items.length - +(chosen >= 0))) % items.length;
  else if ((event.key === 'Enter' || event.key === 'Tab') && chosen >= 0) items[chosen].dispatchEvent(new Event('pointerdown'));
  else return;
  event.preventDefault();
  items.forEach((item, i) => item.ariaSelected = String(i === chosen));
  items[chosen]?.scrollIntoView({ block: 'nearest' });
});

function offer(type: string, blob: Blob) {
  const link = $<HTMLAnchorElement>(`a[download$=${type}]`);
  URL.revokeObjectURL(link.href);
  return link.href = URL.createObjectURL(blob);
}

function draw(source: HTMLImageElement | ImageBitmap, width: number, height: number, background?: string) {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [Math.round(width), Math.round(height)];
  const context = canvas.getContext('2d')!;
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// one compile at a time, then the newest state, at the pace that the service allows
async function run() {
  if (waiting !== undefined) { waiting = true; return; }
  do {
    waiting = false;
    await update();
  } while (waiting);
  waiting = undefined;
}

async function update() {
  const o = options(), source = latexSource(o, image), overlay = image;
  const invalid = form.querySelector<HTMLInputElement>('input:invalid');
  const { error, hint } = invalid ? { error: `${invalid.name}: ${invalid.validationMessage}` } : check(o, keys, STYLES, image);
  status.textContent = error ?? hint ?? '';
  stage.ariaBusy = String(!error);
  if (error) return;
  try {
    const id = source + overlay?.url;
    let pdf = results.get(id);
    if (!pdf) {
      const wait = pause(localStorage);
      if (wait) return later(wait);
      const answer = await compile(source, await packageFiles(o, STYLES, load), overlay);
      if (typeof answer === 'number') {
        localStorage.setItem('fancyqr', JSON.stringify({ until: answer }));
        return later(answer - Date.now());
      }
      pdf = answer;
    }
    results.set(id, pdf);
    offer('pdf', new Blob([pdf], { type: 'application/pdf' }));
    preview.src = offer('svg', new Blob([pdfToSvg(pdf, overlay?.url)], { type: 'image/svg+xml' }));
    await preview.decode();
    const scale = 2048 / Math.max(preview.naturalWidth, preview.naturalHeight);
    draw(preview, preview.naturalWidth * scale, preview.naturalHeight * scale, '#fff').toBlob((blob) => blob && offer('png', blob));
  } catch (problem) {
    status.textContent = (problem as Error).message;
  }
  stage.ariaBusy = 'false';
}

function later(wait: number) {
  const time = new Date(Date.now() + wait).toLocaleTimeString([], { timeStyle: wait > 60000 ? 'short' : 'medium' });
  status.textContent = `The free compile service is at its limit and continues at ${time}.`;
  clearTimeout(timer);
  timer = window.setTimeout(run, wait);
}

const random = (n: number) => Math.floor(Math.random() * n);
const darkColor = () => '#' + [0, 0, 0].map(() => random(130).toString(16).padStart(2, '0')).join('');

$('#styles').innerHTML += STYLES.map((name) =>
  `<label><input type="radio" name="style" value="${name}"><img src="thumbs/${name}.png" alt="">${name}</label>`).join('');
field('style').value = 'default';
loadState();
$('#privacy').hidden = local;
$('#hint').textContent = `Pick ${STYLES.filter((style) => PATTERNS[style][0].length).join(', ')} to choose which patterns appear.`;
form.addEventListener('input', refresh);
$('#patterns').addEventListener('click', ({ target }) => {
  if (!(target instanceof HTMLButtonElement)) return;
  for (const box of document.querySelectorAll<HTMLInputElement>('[data-kind]')) box.checked = target.textContent === 'All';
  refresh();
});
form.addEventListener('submit', (event) => { event.preventDefault(); run(); });
$('#reseed').addEventListener('click', () => { field('seed').value = String(random(10000)); refresh(); });
$('#roll').addEventListener('click', () => {
  field('style').value = STYLES[random(STYLES.length)];
  field('seed').value = String(random(10000));
  field('colors').value = ['', 'gradient'][random(2)];
  field('left').value = darkColor();
  field('right').value = darkColor();
  field('angle').value = String(random(24) * 15);
  refresh();
});
field('image').addEventListener('change', async () => {
  const file = field('image').files?.[0];
  const bitmap = file && await createImageBitmap(file).catch(() => undefined);
  if (bitmap) {
    const scale = Math.min(1, 400 / Math.max(bitmap.width, bitmap.height));
    image = { url: draw(bitmap, bitmap.width * scale, bitmap.height * scale).toDataURL(), ratio: bitmap.width / bitmap.height };
    field('level').value = 'H';
  } else image = undefined;
  refresh();
  if (file && !bitmap) { clearTimeout(timer); status.textContent = 'This file is not an image the browser can read.'; }
});
$('#copy').addEventListener('click', async ({ target }) => {
  const copied = await navigator.clipboard.writeText($('#source').textContent!).then(() => true, () => false);
  (target as HTMLElement).textContent = copied ? 'Copied' : 'Select it below';
  setTimeout(() => (target as HTMLElement).textContent = 'Copy LaTeX', 1500);
});
load('fancyqr.sty').then((sty) => { keys = optionKeys(sty); refresh(); }, (error) => status.textContent = error.message);
