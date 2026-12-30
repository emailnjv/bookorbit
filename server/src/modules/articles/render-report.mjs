import { parentPort, workerData } from 'node:worker_threads';
import { load } from 'cheerio';
import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import { tex } from '@mdit/plugin-tex';
import sharp from 'sharp';

// The SVG rasterizer cannot resolve beautiful-mermaid's CSS variables or color-mix().
const diagramInk = new Map(
  Object.entries({
    bg: '#fff',
    fg: '#181818',
    _text: '#181818',
    '_text-sec': '#363636',
    '_text-muted': '#535353',
    '_text-faint': '#737373',
    _line: '#404040',
    _arrow: '#181818',
    '_node-fill': '#f5f5f5',
    '_node-stroke': '#555',
    '_group-fill': '#fff',
    '_group-hdr': '#e9e9e9',
    '_inner-stroke': '#aaa',
    '_key-badge': '#ddd',
  }),
);
const seriesInk = ['#183b56', '#af4720', '#176e53', '#885491', '#796305'];
function diagramSvg(svg) {
  const resolve = (value) =>
    value.replace(/var\(--([\w-]+)\)/g, (_, key) => {
      const series = /^xychart-(color|bar-fill)-(\d+)$/.exec(key);
      if (series) return seriesInk[Number(series[2]) % seriesInk.length];
      if (!diagramInk.has(key)) throw new Error('Unsupported diagram color');
      return diagramInk.get(key);
    });
  return svg
    .replace(
      /<style>([\s\S]*?)<\/style>/g,
      (_, css) => '<style>' + resolve(css.replace(/@import\s+url\([^)]*\);|\bsvg\s*\{[^}]*\}/g, '')) + '</style>',
    )
    .replace(/\b(?:stroke|fill)="var\(--[\w-]+\)"/g, resolve);
}

let math;
async function equation(input, display, mathml) {
  if (!math) {
    const { mathjax } = await import('mathjax-full/js/mathjax.js');
    const { TeX } = await import('mathjax-full/js/input/tex.js');
    const { MathML } = await import('mathjax-full/js/input/mathml.js');
    const { SVG } = await import('mathjax-full/js/output/svg.js');
    const { liteAdaptor } = await import('mathjax-full/js/adaptors/liteAdaptor.js');
    const { RegisterHTMLHandler } = await import('mathjax-full/js/handlers/html.js');
    await import('mathjax-full/js/input/tex/ams/AmsConfiguration.js');
    const adaptor = liteAdaptor();
    RegisterHTMLHandler(adaptor);
    const doc = mathjax.document('', {
      InputJax: [new TeX({ packages: ['base', 'ams'], maxMacros: 500, maxBuffer: 8192 }), new MathML()],
      OutputJax: new SVG({ fontCache: 'none' }),
    });
    math = { doc, adaptor };
  }
  const { doc, adaptor } = math;
  const node = doc.convert(input, { display, format: mathml ? 'MathML' : 'TeX' });
  const svg = adaptor.outerHTML(adaptor.firstChild(node));
  if (svg.includes('data-mjx-error') || svg.includes('merror')) throw new Error('Equation not supported');
  return svg.replaceAll('currentColor', 'black');
}
const safeTags = new Set(
  'p div section article h1 h2 h3 h4 h5 h6 b strong i em u s blockquote code pre ol ul li a img br hr span figure figcaption table tbody thead tr td th sup sub'.split(
    ' ',
  ),
);
const md = new MarkdownIt({ html: false, maxNesting: 32 }).use(footnote).use(tex, {
  delimiters: 'all',
  mathFence: true,
  render: (input, display) => '<span class="report-' + (display ? 'block' : 'inline') + '">' + md.utils.escapeHtml(input) + '</span>',
});
function address(raw, base) {
  try {
    const url = new URL(raw, base || undefined);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && url.href.length <= 2048) return url.href;
  } catch {
    return undefined;
  }
}
async function render({ format, body, sourceUrl }) {
  const $ = load(format === 'markdown' ? md.render(body) : body, {}, false);
  if ($('*').length > 30000) throw new Error('Too many elements');
  const warnings = new Set();
  $('script,style,iframe,object,embed,template,form,noscript,head,title,link,base,meta').remove();
  const assets = new Map();
  let budget = 12 * 1024 * 1024,
    count = 0;
  for (const node of $(
    'math,svg,.report-inline,.report-block,pre > code.language-mermaid,pre > code.language-svg,pre > code.language-math,img,canvas',
  ).toArray()) {
    const element = $(node);
    const kind = node.name;
    const input = kind === 'svg' || kind === 'math' ? $.xml(node) : element.text();
    const description =
      element.attr('alt') || element.attr('aria-label') || element.find('title').first().text() || input || 'Image unavailable offline';
    const target = kind === 'code' ? element.parent() : element;
    try {
      if (++count > 160 || budget <= 0 || input.length > 8192 || kind === 'canvas') throw new Error('Asset limit');
      let raw;
      if (kind === 'img') {
        const data = /^data:image\/(?:png|jpeg|gif);base64,([a-z0-9+/=]+)$/i.exec(element.attr('src') || '');
        if (!data) throw new Error('Offline image required');
        raw = Buffer.from(data[1], 'base64');
        if (
          !['89504e47', 'ffd8ffe0', '47494638'].some(
            (prefix) => raw.toString('hex', 0, 4).startsWith(prefix) || (prefix === 'ffd8ffe0' && raw.toString('hex', 0, 3) === 'ffd8ff'),
          )
        )
          throw new Error('Invalid image');
      } else {
        let svg;
        if (kind === 'svg' || element.hasClass('language-svg')) {
          if (
            !/^<svg[\s>]/i.test(input) ||
            /<(?!\/?(?:svg|g|circle|path|rect|line|text|tspan|polyline|polygon|ellipse|title|desc)\b)|\bon\w+\s*=|style\s*=|\\|&#/i.test(input)
          )
            throw new Error('Unsupported SVG');
          svg = input;
        } else if (element.hasClass('language-mermaid')) {
          const { renderMermaidSVG } = await import('beautiful-mermaid');
          svg = diagramSvg(renderMermaidSVG(input, { font: 'sans-serif', transparent: true }));
        } else svg = await equation(input, !element.hasClass('report-inline'), kind === 'math');
        if (/(?:href|src)\s*=|@import|<!|<script|foreignObject|url\s*\(\s*[^#]/i.test(svg) || svg.length > 2000000)
          throw new Error('External reference');
        raw = Buffer.from(svg);
      }
      const data = await sharp(raw, { limitInputPixels: 12000000, density: kind === 'img' ? 72 : 144 })
        .timeout({ seconds: 2 })
        .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: 'white' })
        .png()
        .toBuffer();
      if (data.length > budget) throw new Error('Asset limit');
      budget -= data.length;
      const image = $('<img>').attr('alt', description.slice(0, 8192));
      assets.set(image[0], data);
      target.replaceWith(image);
    } catch {
      warnings.add('Some visuals could not be embedded. Their text or description is included.');
      target.replaceWith($('<code>').text(description.slice(0, 8192)));
    }
  }
  for (const table of $('table').toArray()) {
    const rows = $(table).find('tr');
    const headers = rows
      .first()
      .children()
      .toArray()
      .map((n) => $(n).text());
    if (headers.length <= 5) continue;
    const fallback = $('<section>');
    for (const row of rows.toArray().slice(1)) {
      const list = $('<ul>');
      $(row)
        .children()
        .each((j, cell) => {
          list.append($('<li>').append($('<strong>').text((headers[j] || 'Column ' + (j + 1)) + ' '), $(cell).contents()));
        });
      fallback.append(list);
    }
    if (fallback.children().length) $(table).replaceWith(fallback);
  }
  const anchors = new Map(),
    sources = new Set();
  let serial = 0;
  for (const n of $('[id],h1,h2,h3,h4,h5,h6').toArray()) {
    const original = n.attribs.id || $(n).text().trim().toLowerCase().replace(/\s+/g, '-');
    const id = 'ref-' + ++serial;
    if (!anchors.has(original)) anchors.set(original, id);
    n.attribs.id = id;
  }
  for (const n of $('*').toArray()) {
    const el = $(n);
    if (!safeTags.has(n.name)) {
      el.replaceWith(el.contents());
      continue;
    }
    const { href, id, alt } = n.attribs;
    n.attribs = {};
    if (id) el.attr('id', id);
    if (n.name === 'img') {
      const asset = assets.get(n);
      if (!asset) {
        el.replaceWith($('<span>').text(alt || ''));
        continue;
      }
      el.attr('alt', alt || '').attr('src', 'data:image/png;base64,' + asset.toString('base64'));
    }
    if (n.name === 'a' && href) {
      if (href.startsWith('#')) {
        const target = anchors.get(href.slice(1));
        if (target) el.attr('href', '#' + target);
      } else {
        const url = address(href, sourceUrl);
        if (url) {
          el.attr('href', url);
          if (sources.size < 250) sources.add(url);
        }
      }
    }
  }
  if (!$.root().text().trim() && !$('img').length) throw new Error('Empty article');
  if (sources.size) {
    const list = $('<ol>');
    for (const url of sources) list.append($('<li>').append($('<a>').attr('href', url).text(url)));
    $.root().append($('<h2>').text('Source links'), list);
  }
  return { html: $.html(), warnings: [...warnings] };
}
try {
  parentPort.postMessage(await render(workerData));
} catch {
  parentPort.postMessage(null);
}
