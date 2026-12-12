export type Options = Record<string, string>;

// \qrcode reads its argument almost verbatim; special characters have an escaped form, \? is a line feed
export const escapeText = (text: string) => text
  .replace(/\r\n?|\u2028|\u2029/g, '\n')
  .replace(/\t/g, ' ')
  .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '')
  .replace(/[\\{}%#&^_~$]/g, '\\$&')
  .replace(/\n/g, '\\?');

export function latexSource(o: Options): string {
  const options = [
    o.style && o.style !== 'default' && `style=${o.style}`,
    o.seed && `seed=${o.seed}`,
    o.level && o.level !== 'M' && `level=${o.level}`,
    o.left && 'l color=fqleft,r color=fqright',
    o.zone,
    o.more?.trim(),
  ].filter(Boolean).join(',');
  const color = (name: string, hex: string) => `\\definecolor{${name}}{HTML}{${hex.slice(1).toUpperCase()}}\n`;
  return '\\documentclass[border=0pt]{standalone}\n\\usepackage{fancyqr}\n' +
    (o.left ? color('fqleft', o.left) + color('fqright', o.right) : '') +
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

export async function compile(source: string, files: Options): Promise<Uint8Array<ArrayBuffer>> {
  const resources = [{ main: true, content: sentSource(source) },
    ...Object.entries(files).map(([path, content]) => ({ path, content }))];
  const response = await fetch('https://latex.ytotech.com/builds/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ compiler: 'pdflatex', resources }),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  }).catch(() => { throw new Error('The compile service could not be reached.'); });
  if (response.ok) return new Uint8Array(await response.arrayBuffer());
  if (response.status === 429) throw new Error('Too many requests. Wait a moment and try again.');
  const logs = (await response.json().catch(() => null))?.log_files;
  throw new Error(logs ? 'LaTeX reported an error.\n\n' + errorLines(Object.values(logs).join('\n'))
    : `The compile service answered with status ${response.status}.`);
}
