import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, errorLines, escapeText, latexSource, packageFiles, sentSource } from './tex.ts';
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
  assert.equal((await compile('', {})).length, 3);
  response = Response.json({ log_files: { 'main.log': log } }, { status: 400 });
  await assert.rejects(compile('', {}), /Undefined control sequence/);
  response = new Response('', { status: 429 });
  await assert.rejects(compile('', {}), /Too many/);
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
