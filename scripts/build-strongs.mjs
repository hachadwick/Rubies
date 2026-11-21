// Builds the Strong's Concordance data used by the app's Strongs tab:
//
//   public/strongs-dict.json  The dictionaries: { "H430": [lemma, transliteration, pronunciation, derivation,
//                             definition, KJV renderings], "G26": [...] }
//   public/kjv-strongs.json   Which Strong's number each word of each KJV verse translates:
//                             { "books": [[["phrase=num|phrase=num|…", …verses], …chapters], …66 books] }
//                             A number is written without its H/G letter when it matches the testament
//                             (Hebrew in the Old Testament, Greek in the New); several numbers are joined by "+".
//
// Sources:
//   - eBible.org "eng-kjv2006" USFM (KJV 1769 with Strong's numbers; public domain):
//     https://ebible.org/Scriptures/eng-kjv2006_usfm.zip, unzipped to a folder.
//   - Open Scriptures Strong's dictionaries (CC BY-SA), https://github.com/openscriptures/strongs:
//     greek/strongs-greek-dictionary.js and hebrew/strongs-hebrew-dictionary.js.
//
// Usage: node scripts/build-strongs.mjs <usfm folder> <strongs-greek-dictionary.js> <strongs-hebrew-dictionary.js>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [usfmDir, greekJs, hebrewJs] = process.argv.slice(2);
if (!usfmDir || !greekJs || !hebrewJs) {
  console.error('Usage: node scripts/build-strongs.mjs <usfm folder> <greek.js> <hebrew.js>');
  process.exit(1);
}

/* ---------- Dictionaries ---------- */

/** The object literal in `var x = {...};`, read as JSON (never run as code). */
function readDictionary(file) {
  const src = readFileSync(file, 'utf8');
  const start = src.indexOf('{', src.indexOf('='));
  const end = src.lastIndexOf('}');
  return JSON.parse(src.slice(start, end + 1));
}

const norm = (n) => n.replace(/^([HG])0+(?=\d)/, '$1');
const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();

const dict = {};
for (const [file, letter] of [
  [hebrewJs, 'H'],
  [greekJs, 'G'],
]) {
  for (const [key, e] of Object.entries(readDictionary(file))) {
    const k = norm(key);
    if (!k.startsWith(letter)) continue;
    dict[k] = [clean(e.lemma), clean(e.xlit ?? e.translit), clean(e.pron), clean(e.derivation), clean(e.strongs_def), clean(e.kjv_def)];
  }
}

/* ---------- Tagged KJV ---------- */

const files = readdirSync(usfmDir)
  .filter((f) => /^\d\d-[0-9A-Z]{3}.*\.usfm$/i.test(f))
  .sort();
if (files.length !== 66) throw new Error(`Expected 66 book files, found ${files.length}`);

const kjv = JSON.parse(readFileSync(new URL('../public/kjv.json', import.meta.url), 'utf8')).books;
const TAG = /\\\+?w ([^|\\]+)\|strong="([^"]+)"\\\+?w\*/g;

let tags = 0;
let mismatches = 0;
const books = files.map((file, bi) => {
  const testament = bi < 39 ? 'H' : 'G';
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
  return chapters.map((verses, ci) => {
    const expected = kjv[bi]?.[ci]?.length ?? 0;
    if ((verses?.length ?? 0) !== expected) {
      mismatches++;
      console.warn(`${file} chapter ${ci + 1}: ${verses?.length ?? 0} verses here, ${expected} in kjv.json`);
    }
    return Array.from({ length: expected }, (_, vi) => {
      const text = (verses?.[vi]?.text ?? '')
        .replace(/\\f .*?\\f\*/g, '') // footnotes
        .replace(/\\x .*?\\x\*/g, ''); // cross references
      const parts = [];
      for (const m of text.matchAll(TAG)) {
        const phrase = m[1].replace(/\s+/g, ' ').trim().replace(/[|=]/g, '');
        const nums = m[2]
          .split(/\s+/)
          .filter(Boolean)
          .map(norm)
          .map((n) => (n[0] === testament ? n.slice(1) : n));
        if (!phrase || !nums.length) continue;
        parts.push(`${phrase}=${nums.join('+')}`);
        tags++;
      }
      return parts.join('|');
    });
  });
});

writeFileSync(new URL('../public/strongs-dict.json', import.meta.url), JSON.stringify(dict));
writeFileSync(new URL('../public/kjv-strongs.json', import.meta.url), JSON.stringify({ books }));
console.log(`Wrote ${Object.keys(dict).length} dictionary entries and ${tags} tagged words (${mismatches} chapters with a different verse count)`);
