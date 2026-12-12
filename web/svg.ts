// Converts the uncompressed PDF of one code to SVG. It knows the operators that fancyqr needs, not all of PDF.

type Matrix = number[];

const multiply = ([a, b, c, d, e, f]: Matrix, [A, B, C, D, E, F]: Matrix): Matrix =>
  [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F];
const round = (n: number) => +n.toFixed(3);
const hex = (rgb: number[]) => '#' + rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
const gray = ([g]: number[]) => hex([g, g, g]);
const cmyk = ([c, m, y, k]: number[]) => hex([c, m, y].map((v) => (1 - v) * (1 - k)));

// `image` takes the place of the images in the PDF
export function pdfToSvg(bytes: Uint8Array, image?: string): string {
  const pdf = new TextDecoder('latin1').decode(bytes);
  const objects = new Map(Array.from(pdf.matchAll(/^(\d+) 0 obj\s([^]*?)\sendobj/gm), (m) => [m[1], m[2]]));
  const forms = new Map(Array.from(pdf.matchAll(/(\/Fm\d+) (\d+) 0 R/g), (m) => [m[1], m[2]]));
  const page = [...objects.values()].find((o) => /\/Type \/Page\b/.test(o)) ?? '';
  const [, box = '0 0 1 1'] = page.match(/\/MediaBox \[([^\]]*)\]/) ?? [];
  const [left, bottom, right, top] = box.trim().split(/\s+/).map(Number);

  let svg = '', group = '';
  const draw = (attributes: string, d: string) => {
    if (attributes !== group) svg += `${group && '</g>\n'}<g ${attributes}>\n`;
    group = attributes;
    svg += `<path d="${d}"/>\n`;
  };

  function run(id: string | undefined, matrix: Matrix, inherited: object) {
    const [dict, content] = objects.get(id ?? '')?.split(/\bstream\r?\n/) ?? [];
    if (!content || dict.includes('/Filter')) throw new Error('This PDF cannot be converted to SVG.');
    const own = dict.match(/\/Matrix \[([^\]]*)\]/);
    let state = {
      fill: '#000000', stroke: '#000000', width: 1, cap: 0, join: 0, dash: [] as number[], ...inherited,
      matrix: own ? multiply(own[1].trim().split(/\s+/).map(Number), matrix) : matrix,
    };
    const stack: typeof state[] = [];
    let path = '', args: string[] = [];

    const points = (v: number[]) => {
      const [a, b, c, d, e, f] = state.matrix, out = [];
      for (let i = 0; i < v.length; i += 2) out.push(round(a * v[i] + c * v[i + 1] + e), round(b * v[i] + d * v[i + 1] + f));
      return out.join(' ');
    };
    const paint = (fill: boolean, stroke: boolean) => {
      const [a, b, c, d] = state.matrix, scale = Math.sqrt(Math.abs(a * d - b * c));
      let attributes = `fill="${fill ? state.fill : 'none'}"`;
      if (stroke) {
        attributes += ` stroke="${state.stroke}" stroke-width="${round(state.width * scale)}"` +
          ` stroke-linecap="${['butt', 'round', 'square'][state.cap]}" stroke-linejoin="${['miter', 'round', 'bevel'][state.join]}"`;
        if (state.dash.length) attributes += ` stroke-dasharray="${state.dash.map((v) => round(v * scale)).join(' ')}"`;
      }
      if (path) draw(attributes, path);
      path = '';
    };
    const operators: Record<string, (v: number[]) => unknown> = {
      q: () => stack.push({ ...state }),
      Q: () => state = stack.pop() ?? state,
      cm: (v) => state.matrix = multiply(v, state.matrix),
      m: (v) => path += 'M' + points(v),
      l: (v) => path += 'L' + points(v),
      c: (v) => path += 'C' + points(v),
      h: () => path += 'Z',
      re: ([x, y, w, h]) => path += `M${points([x, y, x + w, y, x + w, y + h, x, y + h])}Z`,
      f: () => paint(true, false),
      S: () => paint(false, true),
      B: () => paint(true, true),
      n: () => path = '',
      w: ([v]) => state.width = v,
      J: ([v]) => state.cap = v,
      j: ([v]) => state.join = v,
      M: () => {},
      d: () => state.dash = (args[0].match(/[\d.]+/g) ?? []).map(Number),
      g: (v) => state.fill = gray(v),
      G: (v) => state.stroke = gray(v),
      rg: (v) => state.fill = hex(v),
      RG: (v) => state.stroke = hex(v),
      k: (v) => state.fill = cmyk(v),
      K: (v) => state.stroke = cmyk(v),
      Do: () => {
        if (!args[0].startsWith('/Im') || !image) return run(forms.get(args[0]), state.matrix, state);
        const [a, b, c, d, e, f] = state.matrix; // the image fills the unit square, its first row on top
        svg += `${group && '</g>\n'}<image width="1" height="1" preserveAspectRatio="none" href="${image}"` +
          ` transform="matrix(${[a, b, -c, -d, c + e, d + f].join(' ')})"/>\n`;
        group = '';
      },
    };
    for (const [token] of content.split('endstream')[0].matchAll(/\[[^\]]*\]|[^\s[\]]+/g)) {
      if (/^[-+.\d[/]/.test(token)) { args.push(token); continue; }
      if (!operators[token]) throw new Error(`These options work only for the PDF, not for SVG and PNG (operator ${token}).`);
      operators[token](args.map(Number));
      args = [];
    }
  }

  run(page.match(/\/Contents (\d+)/)?.[1], [1, 0, 0, -1, -left, top], {});
  const width = right - left, height = top - bottom;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}pt" height="${height}pt" viewBox="0 0 ${width} ${height}">\n` +
    `${svg}${group && '</g>\n'}</svg>\n`;
}
