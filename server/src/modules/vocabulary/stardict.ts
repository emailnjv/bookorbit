import { load } from 'cheerio';
import { decode, invalid } from './stardict-archive';
export function plain(text: string) {
  const $ = load(text);
  $('script,style').remove();
  $('br').replaceWith('\n');
  $('li,p,div').append('\n');
  return $.root().text().trim();
}

function htmlSenses(html: string) {
  const $ = load(html, {}, false);
  $('script,style,svg').remove();
  $('br').replaceWith('\n');
  const groups = $.root().children('ol');
  if (!groups.length) return [plain(html)];
  const meanings: string[] = [];
  const clean = (text: string) => text.replace(/\s+/gu, ' ').trim();
  let first = 0;
  for (const node of groups.toArray()) {
    const group = $(node);
    const title = clean(group.prev('p').children('b').first().text());
    const extra = /^(?:synonyms?|derived term|usage note|alternative (?:forms?|spellings?))\b/i.test(title);
    for (const item of group.children('li, ol, ul').toArray()) {
      const content = clean($(item).text());
      if (!content) continue;
      const line = (title && item.tagName === 'li' ? title + ' · ' : '') + content;
      if (meanings.length && (extra || item.tagName !== 'li')) meanings[meanings.length - 1] += '\n' + line;
      else meanings.push(line);
    }
    const notes = group
      .nextUntil('ol', 'p')
      .filter((_, p) => !$(p).children('b').length)
      .map((_, p) => clean($(p).text()))
      .get()
      .filter(Boolean);
    if (notes.length && meanings.length > first) {
      meanings[first] += '\nEtymology · ' + notes.join(' ');
      first = meanings.length;
    }
  }
  return meanings.length ? meanings : [plain(html)];
}
export function senses(data: Buffer, format: string) {
  const result: string[] = [];
  let pos = 0,
    field = 0;
  while (pos < data.length) {
    const type = format ? format[field++] : String.fromCharCode(data[pos++]);
    if (!type || !/[A-Za-z]/.test(type)) invalid('Bad field type or data length in .dict.');
    const last = format && field === format.length;
    const binary = type === type.toUpperCase();
    let end = data.length;
    if (!last) {
      if (binary) {
        if (pos + 4 > data.length) invalid('Bad field type or data length in .dict.');
        end = pos + 4 + data.readUInt32BE(pos);
        pos += 4;
      } else end = data.indexOf(0, pos);
    }
    if (end < pos || end > data.length) invalid('Bad field type or data length in .dict.');
    if (!binary && 'mlghxwy'.includes(type)) {
      const value = decode(data.subarray(pos, end)).replace(/\0+$/, '');
      const text = 'gxw'.includes(type) ? plain(value) : value;
      for (const line of type === 'h' ? htmlSenses(value) : text.split(/\r?\n(?=\s*(?:\d+[.)]\s|[•-]\s))|\r?\n\r?\n/)) {
        if (line.includes('\0')) invalid('Unexpected null in .dict text.');
        let rest = line.trim();
        while (rest.length > 5000) {
          const boundary = rest.lastIndexOf(' ', 5000);
          const cut = boundary > 2500 ? boundary : /[\uD800-\uDBFF]/.test(rest[4999]) ? 4999 : 5000;
          result.push(rest.slice(0, cut));
          rest = rest.slice(cut).trimStart();
        }
        if (rest) result.push(rest);
      }
    }
    pos = end + (!binary && !last ? 1 : 0);
  }
  if (!result.length || result.length > 256) invalid('Bad field type or data length in .dict.');
  return result;
}
