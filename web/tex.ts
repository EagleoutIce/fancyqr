export type Options = Record<string, string>;
export type Image = { url: string; ratio: number };

// \qrcode reads its argument almost verbatim; special characters have an escaped form, \? is a line feed
export const escapeText = (text: string) => text
  .replace(/\r\n?|\u2028|\u2029/g, '\n')
  .replace(/\t/g, ' ')
  .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '')
  .replace(/[\\{}%#&^_~$]/g, '\\$&')
  .replace(/\n/g, '\\?');

// splits at the commas outside of braces; undefined if the braces do not match
export function splitOptions(more = ''): string[] | undefined {
  const parts = [''];
  let depth = 0;
  for (const c of more) {
    depth += c === '{' ? 1 : c === '}' ? -1 : 0;
    if (depth < 0) return;
    if (c === ',' && !depth) parts.push(''); else parts[parts.length - 1] += c;
  }
  return depth ? undefined : parts.map((part) => part.trim()).filter(Boolean);
}
const pair = (option: string) => {
  const [key, ...value] = option.split('=');
  return [key.trim(), value.join('=').trim().replace(/^\{(.*)\}$/, '$1')];
};

// the options of the package, without those that make no sense on the page
export const optionKeys = (sty: string) => ['version', 'height', ...Array.from(
  sty.matchAll(/\\define@(?:bool)?key\{fancyqr\}(?:\[[^\]]*\])?\{([^}]+)\}/g), (m) => m[1])]
  .filter((key) => !/^(persist|cache|externalize.*|image|style|seed|compensate|(no )?(figures|extras))$/.test(key)).sort();

const COLORS = ['black', 'blue', 'brown', 'darkgray', 'gray', 'green!50!black', 'olive', 'orange', 'purple', 'red', 'teal', 'violet'];
export function valuesOf(key: string, styles: string[]): string[] {
  const shapes = ['square', 'rounded', 'circle'], boolean = ['true', 'false'];
  return ({
    add: styles.filter((s) => ['halloween', 'christmas', 'snow', 'easter'].includes(s)),
    finder: [...shapes, 'inherit'], 'finder core': [...shapes, 'inherit', 'star', 'pumpkin'],
    alignment: ['finder', 'inherit', 'hide'], gradient: boolean, classic: boolean, eci: boolean, faint: boolean,
  } as Record<string, string[]>)[key] ?? (/color$|^background$/.test(key) ? COLORS : []);
}

const RANGES: Record<string, [number, number]> = {
  version: [0, 40], rounding: [0, .5], 'inner rounding': [-1, 1], 'gradient angle': [-360, 360], 'figure chance': [0, 10], overlap: [0, .3],
};
const UNITS: Record<string, number> = { mm: .1, cm: 1, pt: .0351, bp: .0353, in: 2.54 };
const centimeters = (value: string) => {
  const [, n, unit] = /^(\d*\.?\d+)\s*(mm|cm|pt|bp|in)$/.exec(value) ?? [];
  return +n * UNITS[unit];
};
const luminance = (hex: string) => [.2126, .7152, .0722]
  .reduce((sum, weight, i) => sum + weight * (parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255) ** 2.2, 0);

// what is wrong with the options: `error` stops the compiler, `hint` does not
export function check(o: Options, keys: string[], styles: string[], image?: Image): { error?: string; hint?: string } {
  if (!o.text.trim()) return { error: 'Enter a text.' };
  const room = { L: 2940, M: 2320, Q: 1650, H: 1260 }[o.level] ?? 0;
  const size = new TextEncoder().encode(o.text).length;
  if (size > room) return { error: `The text has ${size} bytes, error correction ${o.level} has room for ${room}.` };
  if (/[\\%$&#^~_]/.test(o.more)) return { error: 'More options: no TeX commands or special characters.' };
  const options = splitOptions(o.more);
  if (!options) return { error: 'More options: the braces do not match.' };
  for (const option of options) {
    const [key, value] = pair(option);
    if (key === 'style' || key === 'seed' || key === 'level') return { error: `Set the ${key} with its own field.` };
    if (!keys.includes(key) && key !== 'tight' && key !== 'padding') {
      const near = keys.find((k) => k.startsWith(key.slice(0, 3)) || k.includes(key));
      return { error: `There is no option “${key}”.${near ? ` Did you mean “${near}”?` : ''}` };
    }
    if (/=\s*$/.test(option)) return { error: `${key} needs a value${valuesOf(key, styles).length ? ', such as ' + valuesOf(key, styles).slice(0, 4).join(', ') : ''}.` };
    const allowed = /color|background/.test(key) ? [] : valuesOf(key, styles);
    for (const v of key === 'add' ? value.split(',').map((s) => s.trim()) : [value])
      if (v && allowed.length && !allowed.includes(v) && !styles.includes(v)) return { error: `${key}: “${v}” is not one of ${allowed.join(', ')}.` };
    const [low, high] = RANGES[key] ?? [];
    if (low !== undefined && !(value !== '' && +value >= low && +value <= high)) return { error: `${key} goes from ${low} to ${high}.` };
    if (/^(size|width|height)$/.test(key) && !(centimeters(value) >= .5 && centimeters(value) <= 50))
      return { error: `${key} needs a length between 5mm and 50cm, such as 3cm.` };
  }
  if ([o.left, o.right, o.single].some((color) => color && luminance(color) > .3))
    return { hint: 'A color is too light, many scanners will fail.' };
  if (image && o.level !== 'H') return { hint: 'An image hides modules, error correction H is safer.' };
  if (size > 400) return { hint: 'A long text makes a dense code, print it large.' };
  return {};
}

export function latexSource(o: Options, image?: Image): string {
  const size = splitOptions(o.more)?.map(pair).find(([key]) => /^(size|width|height)$/.test(key))?.[1] ?? '2cm';
  const width = centimeters(size) * (+o.imagesize || 25) / 100 * Math.min(1, image?.ratio ?? 1);
  const options = [
    o.style && o.style !== 'default' && `style=${o.style}`,
    o.seed && `seed=${o.seed}`,
    o.level && o.level !== 'M' && `level=${o.level}`,
    o.left && `l color=fqleft,r color=fqright${o.angle && o.angle !== '135' ? `,gradient angle=${o.angle}` : ''}`,
    o.single && 'color=fqcolor',
    o.zone,
    o.nofigures && `no figures=${o.nofigures.includes(',') ? `{${o.nofigures}}` : o.nofigures}`,
    o.noextras && `no extras=${o.noextras.includes(',') ? `{${o.noextras}}` : o.noextras}`,
    image && `image={\\includegraphics[width=${+width.toFixed(3)}cm]{image.png}}`,
    o.more?.trim(),
  ].filter(Boolean).join(',');
  const color = (name: string, hex?: string) => hex ? `\\definecolor{${name}}{HTML}{${hex.slice(1).toUpperCase()}}\n` : '';
  return `\\documentclass[border=0pt]{standalone}\n\\usepackage{fancyqr${image ? ',graphicx' : ''}}\n` +
    color('fqleft', o.left) + color('fqright', o.right) + color('fqcolor', o.single) +
    `\\begin{document}\n\\fancyqr${options && `[${options}]`}{${escapeText(o.text)}}\n\\end{document}\n`;
}

// stops at errors, writes no extra files, and leaves the PDF readable for svg.ts
export const sentSource = (source: string) =>
  '\\errorstopmode\\pdfcompresslevel=0 \\pdfobjcompresslevel=0\n' +
  source.replace('\\begin{document}', '\\fancyqrset{persist=false}\n$&');

// the package and all style files named in the options or by another style file
export async function packageFiles(o: Options, styles: string[], load: (name: string) => Promise<string>) {
  const files: Options = { 'fancyqr.sty': await load('fancyqr.sty') };
  const add = async (style: string) => {
    const name = `fancyqr-style-${style}.code`;
    if (style === 'default' || !styles.includes(style) || files[name]) return;
    files[name] = await load(name);
    for (const m of files[name].matchAll(/fancyqr-style-([\w-]+)\.code/g)) await add(m[1]);
  };
  for (const word of `${o.style},${o.more}`.split(/[^\w-]+/)) await add(word);
  return files;
}

export const errorLines = (log: string) =>
  log.match(/^(!|\S+?:\d+: ).*(\n(?!l\.\d).*){0,2}(\nl\.\d.*)?/gm)?.slice(0, 5).join('\n') ?? log.slice(-800);

// serve.py compiles on this computer; the service allows 6 compiles a minute and bans for an hour beyond that
export const local = /^(127\.0\.0\.1|localhost)$/.test(globalThis.location?.hostname);
export function pause(store: Pick<Storage, 'getItem' | 'setItem'>, now = Date.now()): number {
  if (local) return 0;
  const { until = 0, runs = [] } = JSON.parse(store.getItem('fancyqr') ?? '{}') as { until?: number; runs?: number[] };
  const recent = runs.filter((time) => time > now - 61000);
  const wait = Math.max(until - now, recent.length >= 5 ? recent[0] + 61000 - now : 0);
  if (wait <= 0) store.setItem('fancyqr', JSON.stringify({ until, runs: [...recent, now] }));
  return Math.max(wait, 0);
}

// the PDF, or the time of the next try if the service is busy
export async function compile(source: string, files: Options, image?: Image): Promise<Uint8Array<ArrayBuffer> | number> {
  const resources: object[] = [{ main: true, content: sentSource(source) },
    ...Object.entries(files).map(([path, content]) => ({ path, content }))];
  if (image) resources.push({ path: 'image.png', file: image.url.split(',')[1] });
  const response = await fetch(local ? 'compile' : 'https://latex.ytotech.com/builds/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ compiler: 'pdflatex', resources }),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  }).catch(() => { throw new Error('The compile service could not be reached.'); });
  if (response.ok) return new Uint8Array(await response.arrayBuffer());
  if (response.status === 429 || response.status === 503) {
    const seconds = (await response.json().catch(() => null))?.quota?.retry_after ?? 60;
    return Date.now() + 1000 * seconds;
  }
  const logs = (await response.json().catch(() => null))?.log_files;
  throw new Error(logs ? 'LaTeX reported an error.\n\n' + errorLines(Object.values(logs).join('\n'))
    : `The compile service answered with status ${response.status}.`);
}
