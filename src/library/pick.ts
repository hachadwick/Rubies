import type { Para } from './parse';

/**
 * Turning the sentences picked in a Library book into a quote: its paragraphs of text, and every page they're
 * printed on (for the quote's name line, "pp. 47–48").
 *
 * Where a sentence runs onto the next page it stays whole, the page number never shows in the words, and both pages
 * are named. Books imported before page turns were recorded can still have the page number in their text (often
 * with the word broken around it: "congre-47 gation", or the rest of the paragraph starting with "47 gation…" as a
 * paragraph of its own); those are put back together here.
 */

const isNum = (s: string) => /^\d+$/.test(s);
const plus = (pg: string, n: number) => (isNum(pg) ? String(Number(pg) + n) : '');

/** The pages sentence `si` of a paragraph is printed on. */
export function sentencePages(p: Pick<Para, 'pg' | 'pb'>, si: number): string[] {
  let pg = p.pg;
  for (const b of p.pb ?? []) if (b.s < si || (b.s === si && !b.mid)) pg = b.pg;
  const out = [pg];
  for (const b of p.pb ?? []) if (b.s === si && b.mid) out.push(b.pg);
  return out;
}

/** Numbers that could be the page number printed near a paragraph that starts on page `pg`. */
const nearPages = (pg: string) => new Set([pg, plus(pg, 1), plus(pg, -1)].filter(Boolean));

/** Removes a page number caught between the two halves of a broken word: "congre-47 gation" → "congregation". */
function joinBrokenWord(text: string, pg: string): { text: string; crossed: boolean } {
  const near = nearPages(pg);
  let crossed = false;
  const out = text.replace(/(\p{L})-\s?(\d{1,4})\s(\p{Ll})/gu, (m, a: string, n: string, b: string) => {
    if (!near.has(n)) return m;
    crossed = true;
    return a + b;
  });
  return { text: out, crossed };
}

const ENDS_SENTENCE = /[.!?:;…][”’"')\]]*$/;

export function pickQuote(paras: Para[], selected: Set<string>): { paragraphs: string[]; pages: string[] } {
  const paragraphs: string[] = [];
  const pages: string[] = [];
  // The last paragraph added, for joining the rest of a sentence carried onto the next page.
  let prev: { pi: number; endsPara: boolean; lastPage: string } | null = null;

  paras.forEach((p, pi) => {
    const parts: string[] = [];
    const pgs: string[] = [];
    let last = -2;
    let first = -1;
    p.s.forEach((s, si) => {
      if (!selected.has(`${pi}:${si}`)) return;
      if (parts.length && si !== last + 1) parts.push('…');
      if (first < 0) first = si;
      parts.push(s);
      pgs.push(...sentencePages(p, si));
      last = si;
    });
    if (!parts.length) return;

    let text = parts.join(' ');
    const fixed = joinBrokenWord(text, p.pg);
    text = fixed.text;
    if (fixed.crossed && plus(p.pg, 1)) pgs.push(plus(p.pg, 1));

    // "47 gation of the saints…": the end of the paragraph before, split off at a page number.
    const lead = /^(\d{1,4})\s+(?=\S)/.exec(text);
    const before = paragraphs[paragraphs.length - 1];
    if (lead && first === 0 && prev && prev.pi === pi - 1 && prev.endsPara && nearPages(p.pg).has(lead[1]) && !ENDS_SENTENCE.test(before)) {
      const rest = text.slice(lead[0].length);
      paragraphs[paragraphs.length - 1] = /\p{L}-$/u.test(before) && /^\p{Ll}/u.test(rest) ? before.slice(0, -1) + rest : `${before} ${rest}`;
      const next = plus(prev.lastPage, 1);
      pages.push(...pgs.filter(Boolean), ...(next ? [next] : []));
    } else {
      paragraphs.push(text);
      pages.push(...pgs);
    }
    prev = { pi, endsPara: last === p.s.length - 1, lastPage: pgs[pgs.length - 1] };
  });

  // In page order, each once.
  const unique = [...new Set(pages.filter(Boolean))];
  if (unique.every(isNum)) unique.sort((a, b) => Number(a) - Number(b));
  return { paragraphs, pages: unique };
}
