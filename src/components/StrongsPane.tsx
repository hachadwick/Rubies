import { ActionIcon, Badge, Button, Center, Chip, Group, Loader, Stack, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import { ArrowLeft, Search } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { getChapter } from '../bible/kjv';
import { formatRef, type Ref } from '../bible/reference';
import {
  concordance,
  getEntry,
  isHebrew,
  linkNumbers,
  loadStrongs,
  renderings,
  rendersAs,
  searchStrongs,
  strongsReady,
  type Occurrence,
  type StrongsEntry,
} from '../bible/strongs';

const LAST_KEY = 'rubies.strongs';
const PAGE = 100;

/** Waits for the Strong's data (downloaded the first time it's needed). */
export function useStrongs(): { ready: boolean; error: string | null; retry: () => void } {
  const [ready, setReady] = useState(strongsReady);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (ready) return;
    let live = true;
    loadStrongs()
      .then(() => live && setReady(true))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [ready, attempt]);
  return { ready, error, retry: () => (setError(null), setAttempt((n) => n + 1)) };
}

/** Text naming other Strong's numbers, with each number a link to its entry. */
export function Linked({ text, onOpen }: { text: string; onOpen: (num: string) => void }) {
  return (
    <>
      {linkNumbers(text).map((part, i) =>
        typeof part === 'string' ? (
          <Fragment key={i}>{part}</Fragment>
        ) : (
          <UnstyledButton key={i} className="strongs-link" onClick={() => onOpen(part.num)}>
            {part.num}
          </UnstyledButton>
        ),
      )}
    </>
  );
}

/** The word in Hebrew (right to left) or Greek, with its transliteration and pronunciation. */
export function Headword({ entry, size = 'lg' }: { entry: StrongsEntry; size?: 'md' | 'lg' }) {
  return (
    <Group gap="xs" align="baseline" wrap="wrap">
      <span className={`strongs-lemma strongs-lemma-${size}`} dir={isHebrew(entry.num) ? 'rtl' : 'ltr'} lang={isHebrew(entry.num) ? 'he' : 'el'}>
        {entry.lemma}
      </span>
      <Text span fs="italic">
        {entry.xlit}
      </Text>
      {entry.pron && (
        <Text span c="dimmed" size="sm">
          ({entry.pron})
        </Text>
      )}
    </Group>
  );
}

interface Props {
  tabs: React.ReactNode;
  /** The entry to show, e.g. from right-clicking a word in the Bible. */
  num: string | null;
  /** Changes on each request to show `num`, even the same one again. */
  nonce?: number;
  onOpenRef: (ref: Ref) => void;
}

/**
 * Strong's Concordance: look up a Hebrew or Greek word by its number, by an English word or by the word itself,
 * read Strong's entry for it, and see every verse of the KJV where it's translated (tap one to open it in the Bible).
 */
export function StrongsPane({ tabs, num, nonce, onOpenRef }: Props) {
  const { ready, error, retry } = useStrongs();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<StrongsEntry[] | null>(null);
  // The entries visited, newest last, for the back button.
  const [trail, setTrail] = useState<string[]>(() => {
    if (num) return [num];
    try {
      const last = localStorage.getItem(LAST_KEY);
      return last ? [last] : [];
    } catch {
      return [];
    }
  });
  const current = trail[trail.length - 1] ?? null;
  const scroller = useRef<HTMLDivElement>(null);

  // Shown from elsewhere (a word right-clicked in the Bible).
  useEffect(() => {
    if (!num) return;
    setResults(null);
    setTrail((t) => (t[t.length - 1] === num ? t : [...t, num]));
  }, [num, nonce]);

  useEffect(() => {
    try {
      if (current) localStorage.setItem(LAST_KEY, current);
    } catch {
      /* not remembered */
    }
    scroller.current?.scrollTo({ top: 0 });
  }, [current]);

  const open = (n: string) => {
    setResults(null);
    setTrail((t) => [...t, n]);
  };

  const runSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const found = searchStrongs(query);
    // A number goes straight to its entry.
    if (found.length === 1 && /^[HG]?\s*\d+$/i.test(query.trim())) return open(found[0].num);
    setResults(found);
  };

  return (
    <section className="pane bible-pane strongs-pane" aria-label="Strong's Concordance">
      {tabs}
      <form className="lookup" onSubmit={runSearch}>
        <TextInput
          type="search"
          size="md"
          radius="xl"
          variant="filled"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          placeholder="Strong's number (H430, G26) or a word (love, agape)"
          aria-label="Search Strong's Concordance"
          leftSection={<Search size={18} />}
        />
      </form>
      <div className="list-scroll strongs-scroll" ref={scroller}>
        {error ? (
          <Stack align="center" mt="xl">
            <Text c="dimmed">{error}</Text>
            <Button variant="light" onClick={retry}>
              Try again
            </Button>
          </Stack>
        ) : !ready ? (
          <Center mt="xl">
            <Stack align="center" gap="xs">
              <Loader type="dots" />
              <Text c="dimmed" size="sm">
                Opening Strong’s Concordance…
              </Text>
            </Stack>
          </Center>
        ) : results ? (
          <Results results={results} query={query} onOpen={open} onClose={() => setResults(null)} />
        ) : current && getEntry(current) ? (
          <EntryView
            key={current}
            entry={getEntry(current)!}
            onOpen={open}
            onBack={trail.length > 1 ? () => setTrail((t) => t.slice(0, -1)) : undefined}
            onOpenRef={onOpenRef}
          />
        ) : (
          <Welcome onOpen={open} />
        )}
      </div>
    </section>
  );
}

function Welcome({ onOpen }: { onOpen: (num: string) => void }) {
  return (
    <Stack gap="sm" p="md" maw={520}>
      <Text fw={700} size="lg">
        Strong’s Concordance
      </Text>
      <Text size="sm">
        Every word of the King James Bible is numbered by the Hebrew or Greek word it translates. Search for a number or a
        word above, or <b>right-click any word in the Bible</b> (on a phone or iPad, touch and hold it) to see its entry.
      </Text>
      <Text size="sm" c="dimmed">
        Try:{' '}
        {['H430', 'H2617', 'G26', 'G4102'].map((n, i) => (
          <Fragment key={n}>
            {i > 0 && ', '}
            <UnstyledButton className="strongs-link" onClick={() => onOpen(n)}>
              {n}
            </UnstyledButton>
          </Fragment>
        ))}
      </Text>
    </Stack>
  );
}

function Results({ results, query, onOpen, onClose }: { results: StrongsEntry[]; query: string; onOpen: (n: string) => void; onClose: () => void }) {
  return (
    <div>
      <Group justify="space-between" px="md" py="xs">
        <Text size="sm" c="dimmed">
          {results.length ? `${results.length >= 100 ? 'First 100' : results.length} ${results.length === 1 ? 'entry' : 'entries'} for “${query.trim()}”` : `Nothing found for “${query.trim()}”.`}
        </Text>
        <Button size="compact-sm" variant="subtle" onClick={onClose}>
          Close
        </Button>
      </Group>
      <ul className="results">
        {results.map((e) => (
          <li key={e.num}>
            <UnstyledButton className="result strongs-result" onClick={() => onOpen(e.num)}>
              <Group gap="xs" wrap="nowrap" align="baseline">
                <Badge variant="light" radius="sm" style={{ flex: 'none' }}>
                  {e.num}
                </Badge>
                <span className="strongs-lemma strongs-lemma-md" dir={isHebrew(e.num) ? 'rtl' : 'ltr'}>
                  {e.lemma}
                </span>
                <Text span size="sm" fs="italic" truncate>
                  {e.xlit}
                </Text>
              </Group>
              <Text size="sm" c="dimmed" lineClamp={2} mt={2}>
                {e.kjv || e.def}
              </Text>
            </UnstyledButton>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One verse of the concordance, with the word(s) translating the entry marked. */
function OccurrenceRow({ occ, onOpenRef }: { occ: Occurrence; onOpenRef: (ref: Ref) => void }) {
  const text = getChapter(occ.book, occ.chapter)[occ.verse - 1]?.text ?? '';
  const parts = useMemo(() => {
    // Escaped for a regular expression, with either apostrophe matching (’ in the tags, ' in the text shown).
    const phrases = occ.phrases.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['’]/g, "['’]"));
    if (!phrases.length) return [text];
    const re = new RegExp(`\\b(${phrases.join('|')})\\b`, 'g');
    return text.split(re);
  }, [occ, text]);
  const ref = { book: occ.book, chapter: occ.chapter, verse: occ.verse };
  return (
    <li>
      <UnstyledButton className="result" onClick={() => onOpenRef(ref)}>
        <Text component="span" size="xs" fw={700} c="var(--accent)" tt="uppercase" className="result-ref">
          {formatRef(ref)}
        </Text>
        <span className="result-text">{parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : <Fragment key={i}>{p}</Fragment>))}</span>
      </UnstyledButton>
    </li>
  );
}

function EntryView({
  entry,
  onOpen,
  onBack,
  onOpenRef,
}: {
  entry: StrongsEntry;
  onOpen: (num: string) => void;
  onBack?: () => void;
  onOpenRef: (ref: Ref) => void;
}) {
  const all = useMemo(() => concordance(entry.num), [entry.num]);
  const words = useMemo(() => renderings(all), [all]);
  // Only the verses where it's translated by one particular English word.
  const [only, setOnly] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const verses = only ? all.filter((o) => rendersAs(o, only)) : all;

  return (
    <div className="strongs-entry">
      <Group gap="xs" wrap="nowrap" mb="xs">
        {onBack && (
          <Tooltip label="Back">
            <ActionIcon size="lg" onClick={onBack} aria-label="Back to the previous entry">
              <ArrowLeft size={20} />
            </ActionIcon>
          </Tooltip>
        )}
        <Badge size="lg" radius="sm" variant="filled">
          {entry.num}
        </Badge>
        <Text size="sm" c="dimmed">
          {isHebrew(entry.num) ? 'Hebrew' : 'Greek'}
        </Text>
      </Group>
      <Headword entry={entry} />
      <Stack gap={6} mt="sm">
        <Text className="strongs-def">
          <Linked text={entry.def} onOpen={onOpen} />
        </Text>
        {entry.derivation && (
          <Text size="sm" c="dimmed">
            <Linked text={entry.derivation} onOpen={onOpen} />
          </Text>
        )}
        {entry.kjv && (
          <Text size="sm">
            <Text span fw={700} size="sm">
              KJV:{' '}
            </Text>
            <Linked text={entry.kjv} onOpen={onOpen} />
          </Text>
        )}
      </Stack>

      <Text size="xs" fw={700} tt="uppercase" c="dimmed" mt="lg" mb={6} style={{ letterSpacing: '0.06em' }}>
        Found in {all.length.toLocaleString()} {all.length === 1 ? 'verse' : 'verses'}
      </Text>
      {words.length > 1 && (
        <Chip.Group
          value={only ?? ''}
          onChange={(v) => {
            setOnly(typeof v === 'string' && v ? v : null);
            setShown(PAGE);
          }}
        >
          <Group gap={6} mb="xs">
            {words.slice(0, 24).map(([w, n]) => (
              <Chip key={w} value={w} size="xs" variant="light" onClick={() => only === w && setOnly(null)}>
                {w} · {n}
              </Chip>
            ))}
          </Group>
        </Chip.Group>
      )}
      <ul className="results strongs-verses">
        {verses.slice(0, shown).map((o) => (
          <OccurrenceRow key={`${o.book}:${o.chapter}:${o.verse}`} occ={o} onOpenRef={onOpenRef} />
        ))}
      </ul>
      {verses.length > shown && (
        <Center my="md">
          <Button variant="light" onClick={() => setShown((s) => s + PAGE)}>
            Show more ({(verses.length - shown).toLocaleString()} left)
          </Button>
        </Center>
      )}
    </div>
  );
}

/* ---------- A word's entry, over the Bible ---------- */

export interface WordLookup {
  /** Where to show the card (the point clicked or held, in the window). */
  x: number;
  y: number;
  /** The word as it reads in the verse. */
  word: string;
  /** Its Strong's numbers; empty when the word isn't tied to one. Unknown (null) until the data has loaded. */
  nums: string[] | null;
}

/**
 * A small card by a right-clicked (or held) word in the Bible: its Strong's number, the Hebrew or Greek word,
 * Strong's definition and how the KJV renders it, with a button to open the full entry in the Strongs tab.
 */
export function StrongsWordCard({ lookup, onClose, onOpen }: { lookup: WordLookup; onClose: () => void; onOpen: (num: string) => void }) {
  const card = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: lookup.x, top: lookup.y + 12 });

  // Kept on screen: below the word if there's room, otherwise above it.
  useEffect(() => {
    const el = card.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(lookup.x - width / 2, window.innerWidth - width - 8));
    const below = lookup.y + 14;
    const top = below + height > window.innerHeight - 8 ? Math.max(8, lookup.y - height - 14) : below;
    setPos({ left, top });
  }, [lookup, lookup.nums]);

  // Closes on Escape, a click elsewhere, or scrolling the Bible.
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const down = (e: PointerEvent) => !card.current?.contains(e.target as Node) && onClose();
    const scroll = (e: Event) => !card.current?.contains(e.target as Node) && onClose();
    window.addEventListener('keydown', key);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('scroll', scroll, true);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [onClose]);

  const entries = (lookup.nums ?? []).map(getEntry).filter((e): e is StrongsEntry => !!e);

  return (
    <div ref={card} className="strongs-card" role="dialog" aria-label={`Strong's entry for ${lookup.word}`} style={pos}>
      <Text fw={700} mb={4}>
        “{lookup.word}”
      </Text>
      {lookup.nums === null ? (
        <Group gap="xs">
          <Loader size="xs" type="dots" />
          <Text size="sm" c="dimmed">
            Looking it up…
          </Text>
        </Group>
      ) : !entries.length ? (
        <Text size="sm" c="dimmed">
          This word isn’t tied to a Strong’s number. Small words like it were often added by the translators, or belong to
          the word next to them; try that one.
        </Text>
      ) : (
        <Stack gap="sm">
          {entries.map((e) => (
            <div key={e.num}>
              <Group gap="xs" mb={2}>
                <Badge radius="sm" variant="light">
                  {e.num}
                </Badge>
              </Group>
              <Headword entry={e} size="md" />
              <Text size="sm" mt={4} lineClamp={4}>
                {e.def}
              </Text>
              {e.kjv && (
                <Text size="xs" c="dimmed" mt={4} lineClamp={2}>
                  <b>KJV:</b> {e.kjv}
                </Text>
              )}
              <Button
                size="compact-sm"
                variant="light"
                mt={6}
                onClick={() => {
                  onClose();
                  onOpen(e.num);
                }}
              >
                Open in Strongs
              </Button>
            </div>
          ))}
        </Stack>
      )}
    </div>
  );
}
