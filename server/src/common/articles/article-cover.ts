import sharp from 'sharp';
import { load } from 'cheerio';
import { download } from './article-epub';

export async function articleCover(title: string, site: string, lead: string | null, html: string, url: string) {
  const $ = load(html);
  const candidates = [lead, $('img[src]').first().attr('src')];
  for (const src of candidates) {
    if (!src || !URL.canParse(src, url)) continue;
    const target = new URL(src, url);
    if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password) continue;
    try {
      const image = await download(target.href, 4 * 1024 * 1024);
      if (!image) continue;
      const picture = sharp(image.data, { limitInputPixels: 24000000 });
      const dimensions = await picture.metadata();
      if ((dimensions.width ?? 0) < 180 || (dimensions.height ?? 0) < 120) continue;
      return await picture.rotate().resize(640, 900, { fit: 'cover', position: 'attention' }).jpeg({ quality: 88 }).toBuffer();
    } catch {
      continue;
    }
  }
  return articleTitleCard(title, site);
}

export function articleTitleCard(title: string, site: string) {
  const escape = (s: string) =>
    s
      .replace(/\p{Cc}/gu, ' ')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
  const lines: string[] = [];
  const rest = Array.from(title.trim());
  while (rest.length && lines.length < 9) {
    let count = rest.length <= 20 ? rest.length : rest.slice(0, 21).lastIndexOf(' ');
    if (count < 6 && rest.length > 20) count = 20;
    lines.push(rest.splice(0, count).join('').trim());
    while (rest[0] === ' ') rest.shift();
  }
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="900"><rect width="640" height="900" fill="#163340"/><rect x="50" y="72" width="70" height="8" fill="#f3be74"/><g fill="#fff8eb" font-family="sans-serif" font-size="40" font-weight="bold">' +
    lines.map((t, i) => '<text x="50" y="' + (180 + i * 62) + '">' + escape(t) + '</text>').join('') +
    '</g><text x="50" y="830" font-size="24" font-family="sans-serif" fill="#f3be74">' +
    escape(site.slice(0, 34) || 'ARTICLE') +
    '</text></svg>';
  return sharp(Buffer.from(svg)).jpeg().toBuffer();
}
