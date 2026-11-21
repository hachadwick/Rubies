import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { setBibleData } from './kjv';
import { alignTags, concordance, getEntry, linkNumbers, parseTags, searchStrongs, setStrongsData, tagAt } from './strongs';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../public/${name}`, import.meta.url), 'utf8'));
const kjv = read('kjv.json');

beforeAll(() => {
  setBibleData(kjv);
  setStrongsData(read('strongs-dict.json'), read('kjv-strongs.json').books);
});

const text = (b: number, c: number, v: number): string => kjv.books[b - 1][c - 1][v - 1];
/** The tag for the nth (0-based) occurrence of `word` in a verse. */
function tagFor(b: number, c: number, v: number, word: string, nth = 0) {
  const t = text(b, c, v);
  let at = -1;
  for (let i = 0; i <= nth; i++) at = t.indexOf(word, at + 1);
  return tagAt(b, c, v, t, at + 1);
}

describe("Strong's numbers for the words of a verse", () => {
  it('finds the number of a clicked word', () => {
    expect(tagFor(1, 1, 1, 'beginning')?.tag?.nums).toEqual(['H7225']);
    expect(tagFor(1, 1, 1, 'God')?.tag?.nums).toEqual(['H430']);
    expect(tagFor(43, 3, 16, 'loved')?.tag?.nums).toEqual(['G25']);
    expect(tagFor(43, 3, 16, 'begotten')?.tag).toEqual({ phrase: 'only begotten', nums: ['G3439'] });
  });

  it('tells apart the same word used twice in a verse', () => {
    // "that he gave…, that whosoever believeth…": two different Greek words.
    expect(tagFor(43, 3, 16, 'that', 0)?.tag?.nums).toEqual(['G5620']);
    expect(tagFor(43, 3, 16, 'that', 1)?.tag?.nums).toEqual(['G2443']);
  });

  it('leaves words the translators added untagged', () => {
    expect(tagFor(1, 1, 1, 'the')).toEqual({ word: 'the', tag: null });
  });

  it('lines up tags even when the shown text spells an apostrophe differently', () => {
    const owner = alignTags("my Father's house", parseTags('my=3450|Father’s=3962|house=3624', 'G'));
    expect(owner).toEqual([0, 1, 2]);
  });
});

describe("Strong's dictionary and concordance", () => {
  it('has the entry for a number', () => {
    const e = getEntry('G26')!;
    expect(e.lemma).toBe('ἀγάπη');
    expect(e.kjv).toMatch(/love/);
  });

  it('lists every verse a number appears in', () => {
    const occ = concordance('G3439');
    expect(occ.some((o) => o.book === 43 && o.chapter === 3 && o.verse === 16)).toBe(true);
    expect(occ.length).toBeGreaterThan(5);
  });

  it('searches by number, English word and transliteration', () => {
    expect(searchStrongs('H430').map((e) => e.num)).toEqual(['H430']);
    expect(searchStrongs('26').map((e) => e.num)).toEqual(['H26', 'G26']);
    expect(searchStrongs('agape').map((e) => e.num)).toContain('G26');
    expect(searchStrongs('charity').map((e) => e.num)).toContain('G26');
  });

  it('turns numbers in a derivation into links', () => {
    expect(linkNumbers('from G25 (ἀγαπάω);')).toEqual(['from ', { num: 'G25' }, ' (ἀγαπάω);']);
  });
});
