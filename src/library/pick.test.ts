import { describe, expect, it } from 'vitest';
import { citation } from './library';
import { parseBook, type RawItem, type RawPage } from './parse';
import { pickQuote } from './pick';

const all = (paras: { s: string[] }[]) => new Set(paras.flatMap((p, pi) => p.s.map((_, si) => `${pi}:${si}`)));

/** A page of body text whose page number sits low on the page but outside the usual margin band. */
function page(label: string, lines: { text: string; x?: number }[]): RawPage {
  const items: RawItem[] = [];
  let y = 560;
  for (const l of lines) {
    items.push({ str: l.text, x: l.x ?? 69, y, w: l.text.length * 5, h: 10.5 });
    y -= 15;
  }
  items.push({ str: label, x: 200, y: y - 15, w: 10, h: 10.5 });
  return { items, width: 432, height: 648, label };
}

describe('quotes that run onto the next page', () => {
  it('keeps a sentence whole across the page turn and names both pages', () => {
    const book = parseBook(
      [
        page('47', [{ text: 'The whole church gathered in the', x: 81 }, { text: 'hall, and the congre-' }]),
        page('48', [{ text: 'gation sang together. Then they left.' }, { text: 'A new paragraph starts here.', x: 81 }]),
      ],
      { fileName: 'book.pdf' },
    );
    const paras = book.sections[0].paras;
    expect(paras[0].s[0]).toBe('The whole church gathered in the hall, and the congregation sang together.');
    const q = pickQuote(paras, new Set(['0:0']));
    expect(q.paragraphs).toEqual(['The whole church gathered in the hall, and the congregation sang together.']);
    expect(citation({ title: 'The Book', author: '' }, q.pages)).toBe('The Book, pp. 47–48');
    // Only the sentence after the page turn: just page 48.
    expect(pickQuote(paras, new Set(['0:1'])).pages).toEqual(['48']);
  });

  it('repairs books imported before page turns were recorded', () => {
    // The page number caught in the text, in the middle of a broken word.
    const inline = [{ s: ['The congre-47 gation sang.'], pg: '47' }];
    expect(pickQuote(inline, all(inline))).toEqual({ paragraphs: ['The congregation sang.'], pages: ['47', '48'] });

    // The rest of the sentence split off as its own paragraph, starting with the page number.
    const split = [
      { s: ['They met in the hall, and the congre-'], pg: '47' },
      { s: ['47 gation sang together.', 'Then they left.'], pg: '47' },
    ];
    expect(pickQuote(split, all(split))).toEqual({
      paragraphs: ['They met in the hall, and the congregation sang together. Then they left.'],
      pages: ['47', '48'],
    });
  });

  it('leaves ordinary numbers and paragraphs alone', () => {
    const paras = [
      { s: ['He fed them with 5 loaves.'], pg: '12' },
      { s: ['12 baskets were left over.'], pg: '12' },
    ];
    expect(pickQuote(paras, all(paras)).paragraphs).toEqual(['He fed them with 5 loaves.', '12 baskets were left over.']);
  });
});
