import { chapterPreview } from './article-preview';

describe('Article opening page and duration', () => {
  it('excludes navigation, markup, hidden text and the headline from reading time', () => {
    const page = chapterPreview(
      '<head><title>Title</title></head><body><h1>Headline</h1><nav>Menu</nav><p hidden>Aside</p><script>hidden()</script><p>One &amp; two.</p><p>Second paragraph.</p></body>',
    );
    expect(page).toEqual({ headline: 'Headline', firstPage: 'One & two. Second paragraph.', readingMinutes: 1 });
    expect(chapterPreview('<h1>Only a title</h1>')).toMatchObject({ firstPage: null, readingMinutes: null });
  });
  it('rounds up at 200 words per minute and bounds the preview independently', () => {
    for (const words of [200, 201, 2000, 2001]) {
      const page = chapterPreview('<p>' + 'observatory '.repeat(words) + '</p>');
      expect(page.readingMinutes).toBe(Math.ceil(words / 200));
      expect(page.firstPage?.length).toBe(1200);
    }
  });
});
