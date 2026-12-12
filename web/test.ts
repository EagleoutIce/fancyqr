import test from 'node:test';
import assert from 'node:assert/strict';
import { check, compile, errorLines, escapeText, latexSource, optionKeys, packageFiles, pause, sentSource } from './tex.ts';
import { pdfToSvg } from './svg.ts';

test('special characters are escaped and cannot leave the argument', () => {
  assert.equal(escapeText('a%b#c&d^e_f~g$h{}\\'), 'a\\%b\\#c\\&d\\^e\\_f\\~g\\$h\\{\\}\\\\');
  assert.equal(escapeText('x\ny\r\nz\tü\u0000😀'), 'x\\?y\\?z ü😀');
  for (const text of ['}\\end{document}', '\\input{x}', '}}}', '\\\\}'])
    assert.doesNotMatch(escapeText(text).replace(/\\[\\{}]/g, ''), /[\\{}]/);
});

test('the source names only options that are set', () => {
  assert.match(latexSource({ text: 'hi', style: 'default', level: 'M', seed: '', zone: 'padding', more: '' }), /\n\\fancyqr\[padding\]\{hi\}\n/);
  const source = latexSource({ text: 'x', style: 'goo', level: 'H', seed: '4', left: '#1122ff', right: '#000000', zone: 'tight', more: ' add=snow ' });
  assert.match(source, /\\definecolor\{fqleft\}\{HTML\}\{1122FF\}/);
  assert.ok(source.includes('\\fancyqr[style=goo,seed=4,level=H,l color=fqleft,r color=fqright,tight,add=snow]{x}'));
  assert.match(sentSource(source), /^\\errorstopmode.*\n\\documentclass[^]*persist=false\}\n\\begin\{document\}/);
});

test('named styles and the styles they load are sent', async () => {
  const load = async (name: string) => name.includes('christmas') ? '\\input{fancyqr-style-snow.code}' : '';
  const files = await packageFiles({ style: 'goo', more: 'add={christmas,none}' }, ['default', 'goo', 'snow', 'christmas', 'dots'], load);
  assert.deepEqual(Object.keys(files), ['fancyqr.sty', ...['goo', 'christmas', 'snow'].map((s) => `fancyqr-style-${s}.code`)]);
});

test('the service answers with a PDF or the error lines of the log', async (t) => {
  const log = 'x\n! Undefined control sequence.\nl.4 \\undefinedcmd\n               {x}\nmore\n';
  assert.equal(errorLines(log), '! Undefined control sequence.\nl.4 \\undefinedcmd');
  let response = new Response('PDF', { status: 201 });
  t.mock.method(globalThis, 'fetch', async () => response);
  assert.equal((await compile('', {}) as Uint8Array).length, 3);
  response = Response.json({ log_files: { 'main.log': log } }, { status: 400 });
  await assert.rejects(compile('', {}), /Undefined control sequence/);
  response = Response.json({ quota: { retry_after: 3600 } }, { status: 429 });
  assert.ok(await compile('', {}) as number > Date.now() + 3500000);
});

const pdf = (content: string) => new TextEncoder().encode([
  `1 0 obj\n<< /Matrix [1 0 0 1 1 0] >>\nstream\n${content}\nendstream\nendobj`,
  '2 0 obj\n<< >>\nstream\nq 2 0 0 2 0 0 cm /Fm1 Do Q\nendstream\nendobj',
  '3 0 obj\n<< /XObject << /Fm1 1 0 R >> >>\nendobj',
  '4 0 obj\n<< /Type /Page\n/Contents 2 0 R /Resources 3 0 R /MediaBox [0 0 20 20] >>\nendobj',
].join('\n'));

test('paths, colors and strokes are transformed', () => {
  const svg = pdfToSvg(pdf('1 0 0 rg 0 0 2 2 re f q 0 G 3 w 1 J 0 0 m 1 1 2 2 3 3 c S Q 4 4 m 5 5 l h f'));
  assert.match(svg, /viewBox="0 0 20 20"/);
  assert.match(svg, /<g fill="#ff0000">\n<path d="M2 20 6 20 6 16 2 16Z"\/>/);
  assert.match(svg, /stroke="#000000" stroke-width="6" stroke-linecap="round".*\n<path d="M2 20C4 18 6 16 8 14"/);
  assert.match(svg, /<g fill="#ff0000">\n<path d="M10 12L12 10Z"/);
  assert.throws(() => pdfToSvg(pdf('BT')), /operator BT/);
});

test('senseless options are found before the compiler runs', () => {
  const keys = optionKeys('\\define@key{fancyqr}{finder core}{}\\define@key{fancyqr}{rounding}{}\\define@key{fancyqr}{add}{}\\define@key{fancyqr}{size}{}\\define@boolkey{fancyqr}[x@]{classic}[true]{}\\define@boolkey{fancyqr}[x@]{persist}[true]{}');
  assert.deepEqual(keys, ['add', 'classic', 'finder core', 'height', 'rounding', 'size', 'version']);
  const error = (more: string, other = {}) => check({ text: 'x', level: 'M', more, ...other }, keys, ['default', 'snow', 'christmas']).error;
  for (const fine of ['', 'rounding=.2, add={snow,christmas}', 'finder core=star,size=3cm,tight', 'version=7'])
    assert.equal(error(fine), undefined, fine);
  assert.match(error('findr core=star')!, /Did you mean “finder core”/);
  assert.match(error('add={snow')!, /braces/);
  assert.match(error('size=2cm,add=')!, /add needs a value, such as snow/);
  assert.match(error('add={snow,lava}')!, /lava/);
  assert.match(error('rounding=7')!, /from 0 to 0.5/);
  assert.match(error('size=900cm')!, /between/);
  assert.match(error('seed=4')!, /own field/);
  assert.match(error('size=\\maxdimen')!, /no TeX commands/);
  assert.match(error('', { text: ' ' })!, /Enter a text/);
  assert.match(error('', { text: 'ü'.repeat(700), level: 'H' })!, /1400 bytes/);
  assert.match(check({ text: 'x', level: 'M', left: '#ffff00' }, keys, []).hint!, /too light/);
});

test('an image is included, sized by its shape, and shown in the SVG', () => {
  const o = { text: 'x', level: 'H', imagesize: '25' };
  assert.match(latexSource(o, { url: '', ratio: 2 }), /graphicx[^]*image=\{\\includegraphics\[width=0\.5cm\]\{image\.png\}\}/);
  assert.match(latexSource(o, { url: '', ratio: .5 }), /width=0\.25cm/);
  assert.match(pdfToSvg(pdf('q 2 0 0 2 0 0 cm /Im1 Do Q'), 'data:x'), /<image [^>]*href="data:x" transform="matrix\(4 0 0 4 2 16\)"/);
});

test('the page stays below the limit of the service', () => {
  let saved: string | null = null;
  const store = { getItem: () => saved, setItem: (_: string, value: string) => { saved = value; } };
  for (let i = 0; i < 5; i++) assert.equal(pause(store, 1e6 + i), 0);
  assert.equal(pause(store, 1e6 + 1000), 60000);
  assert.equal(pause(store, 1e6 + 61001), 0);
  saved = JSON.stringify({ until: 5e6 });
  assert.equal(pause(store, 4e6), 1e6);
});
