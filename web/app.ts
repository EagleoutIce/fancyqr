import { check, compile, latexSource, optionKeys, packageFiles, valuesOf, type Image, type Options } from './tex.ts';
import { pdfToSvg } from './svg.ts';

declare const STYLES: string[]; // set by build.sh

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

const options = () => Object.fromEntries([...new FormData(form)].filter(([, value]) => typeof value === 'string')) as Options;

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
    if (input.type === 'checkbox') input.checked = true;
    else input.value = value;
    if (!input.value && value) input.value = before;
  }
}

// comments and indentation are of no use to TeX
const load = (name: string) => texts.get(name) ?? texts.set(name, fetch('tex/' + name).then(async (response) => {
  if (!response.ok) throw new Error(`Cannot load ${name}.`);
  return (await response.text()).replace(/^[ \t]+/gm, '').replace(/^%.*\n/gm, '');
})).get(name)!;

function refresh() {
  for (const part of document.querySelectorAll<HTMLFieldSetElement>('[data-for]'))
    part.hidden = part.disabled = part.dataset.for === 'image' ? !image : part.dataset.for !== field('colors').value;
  const o = options();
  $('#source').textContent = latexSource(o, image);
  saveState(o);
  suggest(o.more);
  clearTimeout(timer);
  if (!o.manual) timer = window.setTimeout(run, 500);
}

// completes the option or the value after the last comma
function suggest(more: string) {
  const [, before, key, value] = /^(.*?)([^,{}=]*)(=[^,{}]*)?$/s.exec(more)!;
  const start = before + key.match(/^\s*/)![0];
  const found = value === undefined ? keys : valuesOf(key.trim(), STYLES).map((v) => `${key.trim()}=${v}`);
  $('#keys').replaceChildren(...found.map((text) => new Option('', start + text)));
}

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

// one compile at a time, then the newest state; a busy service is asked again after a while
async function run() {
  if (waiting !== undefined) { waiting = true; return; }
  for (let pause = 2000; waiting !== false; ) {
    waiting = false;
    if (await update()) { pause = 2000; continue; }
    await new Promise((resolve) => setTimeout(resolve, pause));
    pause = Math.min(2 * pause, 20000);
    waiting = true;
  }
  waiting = undefined;
}

// false if the service is busy
async function update() {
  const o = options(), source = latexSource(o, image), overlay = image;
  const invalid = form.querySelector<HTMLInputElement>('input:invalid');
  const { error, hint } = invalid ? { error: `${invalid.name}: ${invalid.validationMessage}` } : check(o, keys, STYLES, image);
  status.textContent = error ?? hint ?? '';
  stage.ariaBusy = String(!error);
  if (error) return true;
  try {
    const id = source + overlay?.url;
    const pdf = results.get(id) ?? await compile(source, await packageFiles(o, STYLES, load), overlay);
    if (!pdf) return false;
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
  return true;
}

const random = (n: number) => Math.floor(Math.random() * n);
const darkColor = () => '#' + [0, 0, 0].map(() => random(130).toString(16).padStart(2, '0')).join('');

$('#styles').innerHTML += STYLES.map((name) =>
  `<label><input type="radio" name="style" value="${name}"><img src="thumbs/${name}.png" alt="">${name}</label>`).join('');
field('style').value = 'default';
loadState();
form.addEventListener('input', refresh);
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
