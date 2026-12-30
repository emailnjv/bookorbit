import { load } from 'cheerio';
import { Open } from 'unzipper';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { safeFetch } from '../utils/safe-fetch';

function xml(value: string) {
  return value
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}
const allowed = new Set(
  'p div section article h1 h2 h3 h4 h5 h6 b strong i em u s blockquote code pre ol ul li a img br hr span figure figcaption table tbody thead tr td th sup sub'.split(
    ' ',
  ),
);

export async function download(src: string, limit: number) {
  const res = await safeFetch(src, { redirect: 'error', signal: AbortSignal.timeout(5000) }, { pinResolvedAddress: true });
  const mime = res.headers.get('content-type')?.split(';')[0];
  if (!res.ok || !mime || !['image/jpeg', 'image/png', 'image/gif'].includes(mime) || !res.body) {
    await res.body?.cancel();
    return;
  }
  const parts: Uint8Array[] = [];
  for await (const chunk of res.body) {
    limit -= chunk.byteLength;
    if (limit < 0) return;
    parts.push(chunk);
  }
  return { mime, data: Buffer.concat(parts) };
}
type ArticleImages = Map<number, { mime: string; data: Buffer }>;

// Only reuse assets when the active edition is known to have the same source.
// Keep the original image ordinals, including any unavailable images replaced by alt text.
export async function embeddedImages(path: string): Promise<ArticleImages> {
  const zip = await Open.file(path);
  const result: ArticleImages = new Map();
  let budget = 12 * 1024 * 1024;
  for (const item of zip.files) {
    const match = /^img(\d{1,2})\.(png|jpeg|gif)$/.exec(item.path);
    if (!match || Number(match[1]) >= 24) continue;
    if (item.uncompressedSize > Math.min(budget, 4 * 1024 * 1024)) throw new Error('Invalid saved article image');
    const data = await item.buffer();
    if (data.length !== item.uncompressedSize) throw new Error('Incomplete saved article image');
    budget -= data.length;
    result.set(Number(match[1]), { mime: 'image/' + match[2], data });
  }
  return result;
}

export async function articleEpub(
  id: string,
  title: string,
  content: string,
  url: string,
  meta?: {
    byline: string[];
    publisher: string | null;
    language: string | null;
    publishedDate: string | null;
    cover?: Buffer;
    images?: ArticleImages;
    technical?: boolean;
    submittedAt?: Date;
  },
) {
  const $ = load(content.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, ''), {}, false);
  $('script,style,iframe,object,embed,svg,math,template,form,noscript').remove();
  for (const el of $('*').toArray()) {
    if (!('attribs' in el)) continue;
    const node = $(el);
    if (!allowed.has(el.name)) {
      node.replaceWith(node.contents());
      continue;
    }
    const { href, src, alt, id: anchor } = el.attribs;
    el.attribs = {};
    if (meta?.technical && anchor && /^ref-\d+$/.test(anchor)) node.attr('id', anchor);
    if (meta?.technical && el.name === 'a' && href && /^#ref-\d+$/.test(href)) {
      node.attr('href', href);
      continue;
    }
    if (el.name === 'img') {
      node.attr('alt', alt ?? '');
    }
    const raw = el.name === 'a' ? href : el.name === 'img' ? src : null;
    if (raw && URL.canParse(raw, url || undefined)) {
      const target = new URL(raw, url || undefined);
      if (['http:', 'https:'].includes(target.protocol) && !target.username && !target.password)
        node.attr(el.name === 'a' ? 'href' : 'src', target.href);
    }
  }
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, extendedTimestamp: false, dataDescriptor: false });
  const add = (name: string, data: string | Buffer) =>
    zip.add(name, new Uint8ArrayReader(Buffer.from(data)), {
      level: name === 'mimetype' ? 0 : 6,
      ...(meta?.submittedAt ? { lastModDate: meta.submittedAt } : {}),
    });
  await add('mimetype', 'application/epub+zip');
  // KOReader samples the first KiB. Two editions can otherwise start with identical large images.
  const marker = meta?.technical ? '<!-- BookOrbit ' + Buffer.from(id).toString('hex') + ' -->' : '';
  await add(
    'META-INF/container.xml',
    marker +
      '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  let images = '',
    budget = 12 * 1024 * 1024;
  for (const [i, img] of $('img').toArray().entries()) {
    const src = $(img).attr('src');
    const asset = meta?.images
      ? meta.images.get(i)
      : src && i < 24 && budget > 0
        ? await download(src, Math.min(budget, 4 * 1024 * 1024)).catch(() => undefined)
        : undefined;
    if (!asset) {
      $(img).replaceWith($('<span>').text($(img).attr('alt') ?? ''));
      continue;
    }
    budget -= asset.data.length;
    const name = 'img' + i + '.' + asset.mime.slice(6);
    await add(name, asset.data);
    $(img).attr('src', name);
    images += '<item id="img' + i + '" href="' + name + '" media-type="' + asset.mime + '"/>';
  }
  if (meta?.cover) {
    await add('cover.jpg', meta.cover);
    images += '<item id="cover" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>';
  }
  const label = xml(title);
  const metadata =
    (meta?.byline ?? []).map((name) => '<dc:creator>' + xml(name) + '</dc:creator>').join('') +
    (meta?.publisher ? '<dc:publisher>' + xml(meta.publisher) + '</dc:publisher>' : '') +
    (meta?.publishedDate ? '<dc:date>' + xml(meta.publishedDate) + '</dc:date>' : '') +
    '<dc:source>' +
    xml(url) +
    '</dc:source>';
  const head =
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>' +
    label +
    '</title>' +
    (meta?.technical
      ? '<style>pre,code{white-space:pre-wrap;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%}td,th{border:1px solid;padding:.2em;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>'
      : '') +
    '</head><body>';
  await add('article.xhtml', head + '<h1>' + label + '</h1>' + $.xml() + '</body></html>');
  await add('nav.xhtml', head + '<nav epub:type="toc"><ol><li><a href="article.xhtml">' + label + '</a></li></ol></nav></body></html>');
  await add(
    'book.opf',
    `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">${xml(id)}</dc:identifier><dc:title>${label}</dc:title><dc:language>${xml(meta?.language || 'und')}</dc:language>${metadata}<meta property="dcterms:modified">${(meta?.submittedAt ?? new Date()).toISOString().slice(0, 19)}Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="article" href="article.xhtml" media-type="application/xhtml+xml"/>${images}</manifest><spine><itemref idref="article"/></spine></package>`,
  );
  return Buffer.from(await zip.close());
}
