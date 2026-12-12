import { compile, latexSource, packageFiles } from './tex.ts';
import { pdfToSvg } from './svg.ts';

declare const STYLES: string[]; // set by build.sh

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const form = $<HTMLFormElement>('form');
const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
const preview = $<HTMLImageElement>('#preview');
const status = $('#status');

const options = () => Object.fromEntries(new FormData(form)) as Record<string, string>;

function refresh() {
  field('left').disabled = field('right').disabled = !field('gradient').checked;
  $('#source').textContent = latexSource(options());
}

// the hash holds everything but the text, which stays private
function saveState() {
  const state = Object.entries(options()).filter(([name, value]) => name !== 'text' && value);
  history.replaceState(null, '', '#' + new URLSearchParams(state));
}

function loadState() {
  for (const [name, value] of new URLSearchParams(location.hash.slice(1))) {
    const input = field(name);
    if (!input || name === 'text') continue;
    if (input.type === 'checkbox') input.checked = true;
    else input.value = value;
  }
}

async function load(name: string) {
  const response = await fetch('tex/' + name);
  if (!response.ok) throw new Error(`Cannot load ${name}.`);
  return response.text();
}

function offer(type: string, blob: Blob) {
  const link = $<HTMLAnchorElement>(`a[download$=${type}]`);
  URL.revokeObjectURL(link.href);
  return link.href = URL.createObjectURL(blob);
}

function toPng(image: HTMLImageElement): Promise<Blob> {
  const scale = 2048 / Math.max(image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.naturalWidth * scale);
  canvas.height = Math.round(image.naturalHeight * scale);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('The PNG could not be drawn.'))));
}

async function run() {
  const button = $<HTMLButtonElement>('#compile');
  button.disabled = preview.hidden = true;
  document.querySelectorAll('a[download]').forEach((link) => link.removeAttribute('href'));
  status.textContent = 'Compiling …';
  try {
    const o = options();
    const pdf = await compile(latexSource(o), await packageFiles(o, STYLES, load));
    offer('pdf', new Blob([pdf], { type: 'application/pdf' }));
    preview.src = offer('svg', new Blob([pdfToSvg(pdf)], { type: 'image/svg+xml' }));
    await preview.decode();
    preview.hidden = false;
    offer('png', await toPng(preview));
    status.textContent = 'Done.';
  } catch (error) {
    status.textContent = (error as Error).message;
  }
  button.disabled = false;
}

$('#styles').innerHTML += STYLES.map((name) =>
  `<label><input type="radio" name="style" value="${name}"><img src="thumbs/${name}.png" alt="">${name}</label>`).join('');
field('style').value = 'default';
loadState();
refresh();
form.addEventListener('input', () => { refresh(); saveState(); });
form.addEventListener('submit', (event) => { event.preventDefault(); run(); });
$('#random').addEventListener('click', () => {
  field('seed').value = String(Math.floor(Math.random() * 10000));
  form.dispatchEvent(new Event('input'));
});
$('#copy').addEventListener('click', () => navigator.clipboard.writeText($('#source').textContent!)
  .then(() => status.textContent = 'Copied.', () => status.textContent = 'Copying failed, select the source instead.'));
