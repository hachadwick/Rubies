// Builds public/red-letter.json: where the words of Jesus are in each verse of the app's KJV text (public/kjv.json),
// for showing them in red as in a red-letter Bible.
//
//   { "43:3:16": [[0, 142]], … }   verse key "book:chapter:verse" → [start, end) character ranges in that verse's text
//
// Source: eBible.org "eng-kjv2006" USFM (public domain), whose \wj … \wj* markers enclose the words of Jesus:
// https://ebible.org/Scriptures/eng-kjv2006_usfm.zip, unzipped to a folder. The words are matched to kjv.json word by
// word, so small differences in spelling or punctuation between the two texts don't matter.
//
// Usage: node scripts/build-red-letter.mjs <usfm folder>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const usfmDir = process.argv[2];
if (!usfmDir) {
  console.error('Usage: node scripts/build-red-letter.mjs <usfm folder>');
  process.exit(1);
}

const files = readdirSync(usfmDir)
  .filter((f) => /^\d\d-[0-9A-Z]{3}.*\.usfm$/i.test(f))
  .sort();
if (files.length !== 66) throw new Error(`Expected 66 book files, found ${files.length}`);
const kjv = JSON.parse(readFileSync(new URL('../public/kjv.json', import.meta.url), 'utf8')).books;

const WORD = /[\p{L}\p{M}’']+/gu;
const fold = (s) => s.toLowerCase().replace(/’/g, "'");

/** A verse's USFM as words, each marked whether it's inside \wj … \wj*. */
function sourceWords(usfm) {
  const text = usfm
    .replace(/\\f .*?\\f\*/g, ' ') // footnotes
    .replace(/\\x .*?\\x\*/g, ' ') // cross references
    .replace(/\|strong="[^"]*"/g, ''); // Strong's numbers
  const out = [];
  let red = false;
  // Markers (\wj, \wj*, \+w, \add*, \p …) and the text between them.
  for (const part of text.split(/(\\\+?[a-z0-9]+\*?)/)) {
    if (part === '\\wj' || part === '\\+wj') red = true;
    else if (part === '\\wj*' || part === '\\+wj*') red = false;
    else if (part.startsWith('\\')) continue;
    else for (const m of part.matchAll(WORD)) out.push({ w: fold(m[0]), red });
  }
  return out;
}

/** The red ranges of `text`, given the source's words in order. */
function redRanges(text, src) {
  const ws = [...text.matchAll(WORD)].map((m) => ({ w: fold(m[0]), start: m.index, end: m.index + m[0].length, red: false }));
  // Match the two word lists in order, allowing a few words' slack either way.
  let i = 0;
  for (const s of src) {
    for (let k = i; k < Math.min(ws.length, i + 6); k++) {
      if (ws[k].w === s.w) {
        ws[k].red = s.red;
        ws[k].matched = true;
        i = k + 1;
        break;
      }
    }
  }
  // A word spelt differently in the two texts ("cannot" / "can not") goes with the words around it when both are red.
  for (let k = 0; k < ws.length; k++) {
    if (ws[k].matched) continue;
    let before = k - 1;
    while (before >= 0 && !ws[before].matched) before--;
    let after = k + 1;
    while (after < ws.length && !ws[after].matched) after++;
    ws[k].red = before >= 0 && after < ws.length && ws[before].red && ws[after].red;
  }
  const ranges = [];
  for (let k = 0; k < ws.length; k++) {
    if (!ws[k].red) continue;
    let end = k;
    while (end + 1 < ws.length && ws[end + 1].red) end++;
    // Punctuation straight after the last word belongs with it ("perish," … "life.").
    let stop = ws[end].end;
    while (stop < text.length && !/[\s\p{L}]/u.test(text[stop])) stop++;
    ranges.push([ws[k].start, stop]);
    k = end;
  }
  return ranges;
}

const out = {};
let verses = 0;
files.forEach((file, bi) => {
  const chapters = [];
  let chapter = null;
  let verse = null;
  for (const raw of readFileSync(join(usfmDir, file), 'utf8').split(/\r?\n/)) {
    let line = raw;
    const c = /^\\c (\d+)/.exec(line);
    if (c) {
      chapter = [];
      chapters[Number(c[1]) - 1] = chapter;
      verse = null;
      continue;
    }
    const v = /^\\v (\d+)\s?(.*)$/.exec(line);
    if (v) {
      verse = { n: Number(v[1]), text: '' };
      chapter[verse.n - 1] = verse;
      line = v[2];
    }
    if (verse) verse.text += ' ' + line;
  }
  chapters.forEach((vs, ci) =>
    vs?.forEach((v, vi) => {
      if (!v || !/\\\+?wj\b/.test(v.text)) return;
      const text = kjv[bi]?.[ci]?.[vi];
      if (!text) return;
      const ranges = redRanges(text, sourceWords(v.text));
      if (!ranges.length) return;
      out[`${bi + 1}:${ci + 1}:${vi + 1}`] = ranges;
      verses++;
    }),
  );
});

writeFileSync(new URL('../public/red-letter.json', import.meta.url), JSON.stringify(out));
console.log(`Wrote red letters for ${verses} verses`);
