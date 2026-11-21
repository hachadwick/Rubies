import { bookById } from './books';

/**
 * Strong's Concordance: the Hebrew and Greek dictionaries, and which Strong's number each word of each KJV verse
 * translates (built by scripts/build-strongs.mjs). Both files are downloaded the first time they're needed.
 */

export interface StrongsEntry {
  /** "H430", "G26" */
  num: string;
  /** The word in Hebrew or Greek. */
  lemma: string;
  /** In English letters. */
  xlit: string;
  /** How to say it (Hebrew entries only). */
  pron: string;
  /** Where the word comes from, naming other numbers ("from G25 (ἀγαπάω);"). */
  derivation: string;
  /** Strong's definition. */
  def: string;
  /** How the KJV translates it. */
  kjv: string;
}

/** One tagged word or phrase in a verse: "only begotten" → ["G3439"]. */
export interface Tag {
  phrase: string;
  nums: string[];
}

type Dict = Record<string, [string, string, string, string, string, string]>;

let dict: Dict | null = null;
let tagged: string[][][] | null = null;
let loading: Promise<void> | null = null;

export function loadStrongs(): Promise<void> {
  if (dict && tagged) return Promise.resolve();
  const get = (name: string) =>
    fetch(`${import.meta.env.BASE_URL}${name}`).then((r) => {
      if (!r.ok) throw new Error(`Could not load Strong's Concordance (${r.status})`);
      return r.json();
    });
  loading ??= Promise.all([get('strongs-dict.json'), get('kjv-strongs.json')])
    .then(([d, t]: [Dict, { books: string[][][] }]) => {
      dict = d;
      tagged = t.books;
    })
    .catch((err) => {
      loading = null;
      throw err;
    });
  return loading;
}

/** For tests. */
export function setStrongsData(d: Dict, books: string[][][]) {
  dict = d;
  tagged = books;
  index = null;
}

export const strongsReady = () => !!dict && !!tagged;

/** "h0430", "430" in the Old Testament… → "H430". Returns '' for something that isn't a Strong's number. */
export function normalizeNum(s: string, testament: 'OT' | 'NT' = 'OT'): string {
  const m = /^\s*([HG])?\s*0*(\d{1,5})\s*$/i.exec(s);
  if (!m) return '';
  return `${(m[1] ?? (testament === 'NT' ? 'G' : 'H')).toUpperCase()}${m[2]}`;
}

export function getEntry(num: string): StrongsEntry | null {
  const e = dict?.[num];
  if (!e) return null;
  const [lemma, xlit, pron, derivation, def, kjv] = e;
  return { num, lemma, xlit, pron, derivation, def, kjv };
}

export const isHebrew = (num: string) => num.startsWith('H');

/** The tagged words of a verse, in order. */
export function verseTags(book: number, chapter: number, verse: number): Tag[] {
  const raw = tagged?.[book - 1]?.[chapter - 1]?.[verse - 1];
  if (!raw) return [];
  return parseTags(raw, bookById(book).testament === 'NT' ? 'G' : 'H');
}

export function parseTags(raw: string, letter: 'H' | 'G'): Tag[] {
  return raw.split('|').map((part) => {
    const at = part.lastIndexOf('=');
    return {
      phrase: part.slice(0, at),
      nums: part
        .slice(at + 1)
        .split('+')
        .map((n) => (/^\d/.test(n) ? letter + n : n)),
    };
  });
}

/* ---------- Which word was clicked ---------- */

const WORD = /[\p{L}\p{M}’']+/gu;
const fold = (s: string) => s.toLowerCase().replace(/’/g, "'");

/** The words of a text with where each starts and ends. */
export function words(text: string): { word: string; start: number; end: number }[] {
  return [...text.matchAll(WORD)].map((m) => ({ word: fold(m[0]), start: m.index!, end: m.index! + m[0].length }));
}

/**
 * Lines the tags up with the words of the verse as it's shown, in order: each tag claims the next run of words
 * that spells its phrase (words the translators added, like "the", stay untagged). Returns, for each word of the
 * verse, the index of its tag or -1.
 */
export function alignTags(text: string, tags: Tag[]): number[] {
  const ws = words(text).map((w) => w.word);
  const owner = ws.map(() => -1);
  let from = 0;
  tags.forEach((tag, ti) => {
    const want = words(tag.phrase).map((w) => w.word);
    if (!want.length) return;
    for (let i = from; i + want.length <= ws.length; i++) {
      if (want.every((w, k) => ws[i + k] === w)) {
        for (let k = 0; k < want.length; k++) owner[i + k] = ti;
        from = i + want.length;
        return;
      }
    }
  });
  return owner;
}

/** The word at `offset` in the verse text, and the tag (if any) it belongs to. */
export function tagAt(
  book: number,
  chapter: number,
  verse: number,
  text: string,
  offset: number,
): { word: string; tag: Tag | null } | null {
  const ws = words(text);
  const i = ws.findIndex((w) => offset >= w.start && offset <= w.end);
  if (i < 0) return null;
  const tags = verseTags(book, chapter, verse);
  const owner = alignTags(text, tags)[i];
  return { word: text.slice(ws[i].start, ws[i].end), tag: owner >= 0 ? tags[owner] : null };
}

/* ---------- Concordance ---------- */

export interface Occurrence {
  book: number;
  chapter: number;
  verse: number;
  /** The English word(s) translating it in this verse. */
  phrases: string[];
}

/** Every verse each number appears in, built the first time it's asked for. */
let index: Map<string, Occurrence[]> | null = null;

function buildIndex(): Map<string, Occurrence[]> {
  const out = new Map<string, Occurrence[]>();
  tagged?.forEach((chapters, bi) => {
    const letter = bookById(bi + 1).testament === 'NT' ? 'G' : 'H';
    chapters.forEach((verses, ci) =>
      verses.forEach((raw, vi) => {
        if (!raw) return;
        const seen = new Map<string, Occurrence>();
        for (const tag of parseTags(raw, letter))
          for (const num of tag.nums) {
            let occ = seen.get(num);
            if (!occ) {
              occ = { book: bi + 1, chapter: ci + 1, verse: vi + 1, phrases: [] };
              seen.set(num, occ);
              const list = out.get(num);
              if (list) list.push(occ);
              else out.set(num, [occ]);
            }
            if (!occ.phrases.includes(tag.phrase)) occ.phrases.push(tag.phrase);
          }
      }),
    );
  });
  return out;
}

/** The verses a Strong's number appears in, in Bible order. */
export function concordance(num: string): Occurrence[] {
  index ??= buildIndex();
  return index.get(num) ?? [];
}

/**
 * How the KJV renders a number, most used first: [["word", 140], ["words", 45], …]. Capitals don't count as a
 * different rendering ("Word" and "word" are one), shown as most often written. Each verse counts once.
 */
export function renderings(occurrences: Occurrence[]): [string, number][] {
  const groups = new Map<string, { count: number; forms: Map<string, number> }>();
  for (const o of occurrences) {
    const seen = new Set<string>();
    for (const p of o.phrases) {
      const key = p.toLowerCase();
      const g = groups.get(key) ?? { count: 0, forms: new Map() };
      groups.set(key, g);
      g.forms.set(p, (g.forms.get(p) ?? 0) + 1);
      if (!seen.has(key)) g.count++;
      seen.add(key);
    }
  }
  return [...groups.values()]
    .map((g): [string, number] => [[...g.forms].sort((a, b) => b[1] - a[1])[0][0], g.count])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** Whether a verse renders the number with this word (capitals aside). */
export const rendersAs = (o: Occurrence, word: string) => o.phrases.some((p) => p.toLowerCase() === word.toLowerCase());

/* ---------- Search ---------- */

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();

/**
 * Finds entries by number ("H430", "g26", "26" gives both), by English word as the KJV renders it or as Strong's
 * defines it ("love"), or by the Hebrew/Greek word or its transliteration ("agape").
 */
export function searchStrongs(query: string, limit = 100): StrongsEntry[] {
  const q = query.trim();
  if (!q || !dict) return [];
  const bare = /^\s*0*(\d{1,5})\s*$/.exec(q);
  if (bare) return [`H${bare[1]}`, `G${bare[1]}`].map(getEntry).filter((e): e is StrongsEntry => !!e);
  const num = /^[HG]\s*\d/i.test(q) ? normalizeNum(q) : '';
  if (num) return [getEntry(num)].filter((e): e is StrongsEntry => !!e);

  const needle = plain(q);
  const wordRe = new RegExp(`(^|[^\\p{L}])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u');
  const scored: [number, StrongsEntry][] = [];
  for (const key of Object.keys(dict)) {
    const e = getEntry(key)!;
    const kjv = plain(e.kjv);
    const score = wordRe.test(kjv)
      ? 0
      : plain(e.xlit).includes(needle) || plain(e.lemma).includes(needle)
        ? 1
        : wordRe.test(plain(e.def))
          ? 2
          : -1;
    if (score >= 0) scored.push([score, e]);
  }
  const n = (e: StrongsEntry) => Number(e.num.slice(1));
  scored.sort((a, b) => a[0] - b[0] || a[1].num[0].localeCompare(b[1].num[0]) || n(a[1]) - n(b[1]));
  return scored.slice(0, limit).map(([, e]) => e);
}

/** Splits text that names Strong's numbers ("from G25 (ἀγαπάω);") into text and numbers, for links. */
export function linkNumbers(text: string): (string | { num: string })[] {
  const out: (string | { num: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(/\b([HG])0*(\d{1,5})\b/g)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    out.push({ num: `${m[1]}${m[2]}` });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
