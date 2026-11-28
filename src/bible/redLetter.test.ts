import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { getChapter, redLetterPieces, setBibleData } from './kjv';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../public/${name}`, import.meta.url), 'utf8'));

beforeAll(() => setBibleData(read('kjv.json'), read('red-letter.json')));

/** The red parts of a verse. */
const red = (book: number, chapter: number, verse: number) => {
  const v = getChapter(book, chapter)[verse - 1];
  return redLetterPieces(v.key, v.text)
    .filter((p) => p.red)
    .map((p) => p.text);
};

describe('red letters (the words of Jesus)', () => {
  it('marks what Jesus says, and not the narration around it', () => {
    expect(red(43, 2, 16)).toEqual(['Take these things hence; make not my Father’s house an house of merchandise.']);
    expect(red(43, 3, 3)).toEqual(['Verily, verily, I say unto thee, Except a man be born again, he cannot see the kingdom of God.']);
  });

  it('marks a whole verse that is all his words', () => {
    const v = getChapter(43, 3)[15];
    expect(red(43, 3, 16)).toEqual([v.text]);
  });

  it('leaves verses without his words alone', () => {
    expect(red(43, 11, 35)).toEqual([]); // "Jesus wept."
    expect(red(1, 1, 1)).toEqual([]);
  });

  it('keeps the whole verse text, in order', () => {
    const v = getChapter(66, 22)[19];
    expect(
      redLetterPieces(v.key, v.text)
        .map((p) => p.text)
        .join(''),
    ).toBe(v.text);
    expect(red(66, 22, 20)).toEqual(['Surely I come quickly.']);
  });
});
