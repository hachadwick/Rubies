import {
  ActionIcon,
  Badge,
  Button,
  CloseButton,
  ColorSwatch,
  Group,
  Kbd,
  Menu,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eraser,
  NotebookPen,
  NotebookText,
  Search,
  Trash2,
} from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { bookById } from '../bible/books';
import { chapterCount, getChapter, getPassage, redLetterPieces, searchBible, type SearchResult } from '../bible/kjv';
import { formatRef, parseKey, parseRefs, type Ref, verseKey } from '../bible/reference';
import { db, type HighlightColor, type Note } from '../db';
import { copyText, noteTitle } from '../util';
import { BookPicker } from './BookPicker';
import { ListenButton, PlayerBar, useFollowReading, useStopOnUnmount } from './ReadAloud';
import { startReading, stopReading, useReading } from '../speech';
import { loadStrongs, strongsReady, tagAt } from '../bible/strongs';
import { StrongsWordCard, type WordLookup } from './StrongsPane';

export interface BibleLocation {
  book: number;
  chapter: number;
  /** Verses to scroll to and flash. */
  focus?: [number, number];
  /** Put the focused verse at the top of the pane (a bookmark or highlight) rather than in the middle. */
  top?: boolean;
  /** Changes on every navigation so repeated jumps to the same place still scroll. */
  nonce?: number;
}

interface Props {
  loc: BibleLocation;
  onNavigate: (loc: BibleLocation) => void;
  /** Present when a note is open; inserts the passage into it. */
  onInsert?: (refs: Ref[]) => void;
  onOpenNote: (id: string) => void;
  toast: (msg: string) => void;
  /** The Bible / Library switch, shown at the top of the pane. */
  tabs?: React.ReactNode;
  /** Opens a Strong's number in the Strongs tab. */
  onOpenStrongs?: (num: string) => void;
}

/** Where in a verse's text the point (x, y) falls, or -1 if it isn't on the text itself. */
function textOffsetAt(x: number, y: number, verseEl: HTMLElement, text: string): number {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  const pos = doc.caretPositionFromPoint?.(x, y);
  const range = pos ? null : document.caretRangeFromPoint?.(x, y);
  const node = pos?.offsetNode ?? range?.startContainer;
  const offset = pos?.offset ?? range?.startOffset ?? -1;
  // The verse's words are in its .vtext span (the verse number is in its own <sup>), split into pieces where the
  // words of Jesus are in red: count the text before the piece that was hit.
  const words = verseEl.querySelector('.vtext');
  if (!node || node.nodeType !== Node.TEXT_NODE || !words?.contains(node) || words.textContent !== text) return -1;
  const walker = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
  let before = 0;
  for (let n = walker.nextNode(); n && n !== node; n = walker.nextNode()) before += n.textContent?.length ?? 0;
  return before + offset;
}

/** How long a finger must rest on a word to look it up (a touch screen's right-click). */
const HOLD_MS = 550;

export const HIGHLIGHT_COLORS: HighlightColor[] = ['yellow', 'green', 'blue', 'pink', 'orange'];

/** Groups selected verse numbers into contiguous references: [1,2,3,5] → 1–3, 5. */
function toRefs(book: number, chapter: number, verses: number[]): Ref[] {
  const sorted = [...verses].sort((a, b) => a - b);
  const refs: Ref[] = [];
  for (const v of sorted) {
    const last = refs[refs.length - 1];
    if (last && (last.endVerse ?? last.verse!) + 1 === v) last.endVerse = v;
    else refs.push({ book, chapter, verse: v });
  }
  return refs;
}

export function refsLabel(refs: Ref[]): string {
  if (!refs.length) return '';
  const [first, ...rest] = refs;
  return [formatRef(first), ...rest.map((r) => (r.endVerse ? `${r.verse}–${r.endVerse}` : `${r.verse}`))].join(', ');
}

export function passageText(refs: Ref[]): string {
  return refs
    .map((r) => {
      const vs = getPassage(r);
      const body = vs.map((v) => (vs.length > 1 ? `${v.verse} ${v.text}` : v.text)).join(' ');
      return `${formatRef(r)} (KJV)\n${body}`;
    })
    .join('\n\n');
}

type Panel = { kind: 'search'; query: string; testament?: 'OT' | 'NT'; result: SearchResult } | { kind: 'saved' } | null;

export function BiblePane({ loc, onNavigate, onInsert, onOpenNote, toast, tabs, onOpenStrongs }: Props) {
  const { book, chapter } = loc;
  const [picking, setPicking] = useState(false);

  // Right-click a word (or touch and hold it) for its Strong's Concordance entry.
  const [lookup, setLookup] = useState<WordLookup | null>(null);
  const hold = useRef<{ timer: number; x: number; y: number } | null>(null);
  /** Set after a hold opened a lookup, so the tap that ends it doesn't also select the verse. */
  const heldOpen = useRef(false);
  const lookUpWord = (x: number, y: number, el: HTMLElement, v: { verse: number; text: string }): boolean => {
    const offset = textOffsetAt(x, y, el, v.text);
    if (offset < 0) return false;
    const show = () => {
      const found = tagAt(book, chapter, v.verse, v.text, offset);
      if (!found) return false;
      setLookup({ x, y, word: found.word, nums: found.tag?.nums ?? [] });
      return true;
    };
    if (strongsReady()) return show();
    // First use: the concordance downloads, then the card fills in.
    const word = v.text.slice(0, offset).match(/[\p{L}’']*$/u)?.[0] + (v.text.slice(offset).match(/^[\p{L}’']*/u)?.[0] ?? '');
    if (!word.trim()) return false;
    setLookup({ x, y, word, nums: null });
    loadStrongs()
      .then(show)
      .catch(() => {
        setLookup(null);
        toast('Strong’s Concordance could not be loaded');
      });
    return true;
  };
  const cancelHold = () => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
  };
  const [query, setQuery] = useState('');
  const [panel, setPanel] = useState<Panel>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [flash, setFlash] = useState<[number, number] | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const reading = useReading();
  /** Set when reading aloud reaches the end of a chapter, to carry on with the next one. */
  const keepReading = useRef(false);

  const verses = useMemo(() => getChapter(book, chapter), [book, chapter]);
  const prefix = `${book}:${chapter}:`;

  const highlights = useLiveQuery(
    async () => new Map((await db.highlights.where('key').startsWith(prefix).toArray()).map((h) => [h.key, h.color])),
    [prefix],
  );
  const bookmarks = useLiveQuery(
    // Whole rows, not just primaryKeys(): Dexie's live queries don't notice a delete in a keys-only query, so a
    // removed bookmark stayed on the page until a reload.
    async () => new Set((await db.bookmarks.where('key').startsWith(prefix).toArray()).map((b) => b.key)),
    [prefix],
  );
  const citing = useLiveQuery(async () => {
    const notes = await db.notes
      .where('verseKeys')
      .anyOf(verses.map((v) => v.key))
      .distinct()
      .toArray();
    const map = new Map<string, Note[]>();
    for (const n of notes)
      for (const k of n.verseKeys) if (k.startsWith(prefix)) map.set(k, [...(map.get(k) ?? []), n]);
    return map;
  }, [prefix]);

  // Reset selection and jump to the focused verse on navigation.
  useEffect(() => {
    setSelected([]);
    const el = scroller.current;
    if (!el) return;
    if (loc.focus) {
      setFlash(loc.focus);
      requestAnimationFrame(() =>
        el.querySelector(`[data-verse="${loc.focus![0]}"]`)?.scrollIntoView({ block: loc.top ? 'start' : 'center' }),
      );
      const t = setTimeout(() => setFlash(null), 2200);
      return () => clearTimeout(t);
    }
    el.scrollTop = 0;
  }, [book, chapter, loc.focus, loc.nonce]);

  // Reading aloud: the chapter heading, then each verse. At the end, carry on to the next chapter.
  const listen = (from = 0) => {
    startReading(
      'bible',
      [{ id: 'title', text: `${bookById(book).name}, chapter ${chapter}.` }, ...verses.map((v) => ({ id: String(v.verse), text: v.text }))],
      from,
      () => {
        if (book === 66 && chapter === 22) return;
        keepReading.current = true;
        step(1);
      },
    );
  };
  useEffect(() => {
    // Going somewhere else by hand stops the reading; reaching the end of a chapter carries on.
    if (!keepReading.current) return stopReading('bible');
    keepReading.current = false;
    listen();
  }, [book, chapter]); // eslint-disable-line react-hooks/exhaustive-deps
  useStopOnUnmount('bible');
  useFollowReading('bible', (id) => scroller.current?.querySelector(id === 'title' ? '.chapter-title' : `[data-verse="${id}"]`));
  const readingVerse = reading.owner === 'bible' && reading.status !== 'idle' ? reading.current : undefined;

  const go = (b: number, c: number, focus?: [number, number], top?: boolean) => {
    setPanel(null);
    onNavigate({ book: b, chapter: c, focus, top, nonce: Date.now() });
  };

  const step = (dir: 1 | -1) => {
    let b = book;
    let c = chapter + dir;
    if (c < 1) {
      if (b === 1) return;
      b -= 1;
      c = chapterCount(b);
    } else if (c > chapterCount(b)) {
      if (b === 66) return;
      b += 1;
      c = 1;
    }
    go(b, c);
  };

  const parsed = query.trim() ? parseRefs(query) : [];

  const submitLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    if (parsed.length && getPassage(parsed[0]).length) {
      const r = parsed[0];
      go(r.book, r.chapter, r.verse ? [r.verse, r.endChapter && r.endChapter !== r.chapter ? 999 : (r.endVerse ?? r.verse)] : undefined);
      setQuery('');
      (document.activeElement as HTMLElement | null)?.blur();
      return;
    }
    setPanel({ kind: 'search', query: q, result: searchBible(q) });
  };

  const refs = toRefs(book, chapter, selected);
  const selKeys = selected.map((v) => verseKey(book, chapter, v));
  const allBookmarked = selKeys.length > 0 && selKeys.every((k) => bookmarks?.has(k));
  const citingNotes = [...new Map(selKeys.flatMap((k) => citing?.get(k) ?? []).map((n) => [n.id, n])).values()];

  const setHighlight = async (color: HighlightColor | null) => {
    if (color) await db.highlights.bulkPut(selKeys.map((key) => ({ key, color, createdAt: Date.now() })));
    else await db.highlights.bulkDelete(selKeys);
    setSelected([]);
  };

  const toggleBookmark = async () => {
    if (allBookmarked) {
      await db.bookmarks.bulkDelete(selKeys);
      toast('Bookmark removed');
    } else {
      // One bookmark per passage, stored on its first verse.
      await db.bookmarks.bulkPut(
        refs.map((r) => ({ key: verseKey(r.book, r.chapter, r.verse!), label: formatRef(r), createdAt: Date.now() })),
      );
      toast(`Bookmarked ${refsLabel(refs)}`);
    }
    setSelected([]);
  };

  const copy = async () => {
    try {
      await copyText(passageText(refs));
      toast(`Copied ${refsLabel(refs)}`);
    } catch {
      toast('Copy failed');
    }
    setSelected([]);
  };

  const inFlash = (v: number) => flash && v >= flash[0] && v <= flash[1];
  const atStart = book === 1 && chapter === 1;
  const atEnd = book === 66 && chapter === 22;

  return (
    <section className="pane bible-pane" aria-label="Bible">
      {tabs}
      <header className="pane-head">
        <Button
          variant="subtle"
          color="gray"
          size="md"
          px="xs"
          rightSection={<ChevronDown size={18} />}
          onClick={() => setPicking(true)}
          className="ref-btn"
        >
          {bookById(book).name} {chapter}
        </Button>
        <div className="spacer" />
        <ActionIcon onClick={() => step(-1)} aria-label="Previous chapter" disabled={atStart}>
          <ChevronLeft />
        </ActionIcon>
        <ActionIcon onClick={() => step(1)} aria-label="Next chapter" disabled={atEnd}>
          <ChevronRight />
        </ActionIcon>
        {/* From the first selected verse, if any. */}
        <ListenButton owner="bible" onStart={() => listen(selected.length ? Math.min(...selected) : 0)} />
        <Tooltip label="Bookmarks & highlights">
          <ActionIcon
            variant={panel?.kind === 'saved' ? 'light' : 'subtle'}
            color={panel?.kind === 'saved' ? undefined : 'gray'}
            onClick={() => setPanel(panel?.kind === 'saved' ? null : { kind: 'saved' })}
            aria-label="Bookmarks and highlights"
          >
            <Bookmark />
          </ActionIcon>
        </Tooltip>
      </header>

      <form onSubmit={submitLookup} role="search" className="lookup">
        <TextInput
          type="search"
          size="md"
          radius="xl"
          variant="filled"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          placeholder="Go to John 3:16 or search words…"
          aria-label="Look up a verse or search the Bible"
          autoCapitalize="off"
          autoCorrect="off"
          enterKeyHint="go"
          leftSection={<Search size={18} />}
          rightSectionWidth="auto"
          rightSection={
            query.trim() ? (
              <Group gap={6} pr="sm" wrap="nowrap" style={{ pointerEvents: 'none' }}>
                <Badge variant="light" radius="sm" tt="none" size="lg" fw={500}>
                  {parsed.length ? `Go to ${refsLabel(parsed)}` : 'Search'}
                </Badge>
                <Kbd visibleFrom="sm">↵</Kbd>
              </Group>
            ) : null
          }
        />
      </form>

      {panel?.kind === 'search' && (
        <SearchPanel
          panel={panel}
          onFilter={(testament) => setPanel({ ...panel, testament, result: searchBible(panel.query, 200, testament) })}
          onClose={() => setPanel(null)}
          onGo={(b, c, v) => go(b, c, [v, v])}
          onInsert={onInsert}
        />
      )}
      {panel?.kind === 'saved' && <SavedPanel onGo={(b, c, v) => go(b, c, [v, v], true)} onClose={() => setPanel(null)} />}

      <div className="verses" ref={scroller} hidden={!!panel}>
        <h2 className="chapter-title">
          {bookById(book).name} <span>{chapter}</span>
        </h2>
        {verses.map((v) => {
          const hl = highlights?.get(v.key);
          const notes = citing?.get(v.key);
          return (
            <p
              key={v.verse}
              data-verse={v.verse}
              className={[
                'verse',
                hl && `hl-${hl}`,
                selected.includes(v.verse) && 'selected',
                inFlash(v.verse) && 'flash',
                readingVerse === String(v.verse) && 'reading',
              ]
                .filter(Boolean)
                .join(' ')}
              onClick={() => {
                if (heldOpen.current) {
                  heldOpen.current = false;
                  return;
                }
                setSelected((s) => (s.includes(v.verse) ? s.filter((x) => x !== v.verse) : [...s, v.verse]));
              }}
              onContextMenu={(e) => {
                if (lookUpWord(e.clientX, e.clientY, e.currentTarget, v)) e.preventDefault();
              }}
              onPointerDown={(e) => {
                if (e.pointerType !== 'touch') return;
                cancelHold();
                const el = e.currentTarget;
                const { clientX: x, clientY: y } = e;
                hold.current = {
                  x,
                  y,
                  timer: window.setTimeout(() => {
                    hold.current = null;
                    if (lookUpWord(x, y, el, v)) heldOpen.current = true;
                  }, HOLD_MS),
                };
              }}
              onPointerMove={(e) => {
                if (hold.current && Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > 10) cancelHold();
              }}
              onPointerUp={cancelHold}
              onPointerCancel={cancelHold}
            >
              <sup className="vnum">{v.verse}</sup>
              {/* The words of Jesus in red (see .wj in styles.css; Settings can turn it off). */}
              <span className="vtext">
                {redLetterPieces(v.key, v.text).map((p, i) =>
                  p.red ? (
                    <span key={i} className="wj">
                      {p.text}
                    </span>
                  ) : (
                    <Fragment key={i}>{p.text}</Fragment>
                  ),
                )}
              </span>
              {bookmarks?.has(v.key) && <Bookmark className="vmark vmark-bookmark" size={20} fill="currentColor" aria-label="Bookmarked" />}
              {notes && <NotebookText className="vmark" size={14} aria-label={`Cited in ${notes.length} note(s)`} />}
            </p>
          );
        })}
        <Group justify="space-between" my="xl">
          <Button variant="default" leftSection={<ChevronLeft size={18} />} onClick={() => step(-1)} disabled={atStart}>
            Previous
          </Button>
          <Button variant="default" rightSection={<ChevronRight size={18} />} onClick={() => step(1)} disabled={atEnd}>
            Next
          </Button>
        </Group>
      </div>

      {selected.length > 0 && !panel && (
        <Paper className="action-bar" shadow="xl" withBorder p="sm" role="toolbar" aria-label="Verse actions">
          <Group justify="space-between" wrap="nowrap" mb={8}>
            <Text fw={700} size="lg" truncate>
              {refsLabel(refs)}
            </Text>
            <CloseButton size="lg" onClick={() => setSelected([])} aria-label="Clear selection" />
          </Group>
          <Group gap={6} justify="space-between">
            <Group gap={8}>
              {HIGHLIGHT_COLORS.map((c) => (
                <ColorSwatch
                  key={c}
                  component="button"
                  color={`var(--hl-${c}-solid)`}
                  size={30}
                  onClick={() => setHighlight(c)}
                  aria-label={`Highlight ${c}`}
                  style={{ cursor: 'pointer' }}
                />
              ))}
              <Tooltip label="Remove highlight">
                <ActionIcon size={30} radius="xl" variant="default" onClick={() => setHighlight(null)} aria-label="Remove highlight">
                  <Eraser size={15} />
                </ActionIcon>
              </Tooltip>
            </Group>
            <Group gap={4}>
              <ActionIcon onClick={toggleBookmark} aria-label={allBookmarked ? 'Remove bookmark' : 'Bookmark'}>
                {allBookmarked ? <BookmarkCheck /> : <Bookmark />}
              </ActionIcon>
              <ActionIcon onClick={copy} aria-label="Copy">
                <Copy />
              </ActionIcon>
              {citingNotes.length > 0 && (
                <Menu position="top-end" shadow="md" width={260}>
                  <Menu.Target>
                    <Button variant="light" size="compact-md" leftSection={<NotebookText size={16} />}>
                      {citingNotes.length}
                    </Button>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Label>Cited in your notes</Menu.Label>
                    {citingNotes.map((n) => (
                      <Menu.Item key={n.id} onClick={() => onOpenNote(n.id)}>
                        {noteTitle(n)}
                      </Menu.Item>
                    ))}
                  </Menu.Dropdown>
                </Menu>
              )}
              {onInsert && (
                <Button
                  leftSection={<NotebookPen size={18} />}
                  onClick={() => {
                    onInsert(refs);
                    setSelected([]);
                  }}
                >
                  Add to note
                </Button>
              )}
            </Group>
          </Group>
        </Paper>
      )}

      {!panel && <PlayerBar owner="bible" title={`${bookById(book).name} ${chapter}`} />}
      {lookup && <StrongsWordCard lookup={lookup} onClose={() => setLookup(null)} onOpen={(n) => onOpenStrongs?.(n)} />}

      <BookPicker opened={picking} current={book} onClose={() => setPicking(false)} onPick={(b, c) => (setPicking(false), go(b, c))} />
    </section>
  );
}

function highlightMatches(text: string, query: string) {
  const terms = [
    ...[...query.matchAll(/"([^"]+)"/g)].map((m) => m[1].trim()),
    ...query
      .replace(/"[^"]*"/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w.replace(/\*$/, '')),
  ].filter(Boolean);
  if (!terms.length) return text;
  const re = new RegExp(
    `(\\b(?:${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')).join('|')})\\w*)`,
    'gi',
  );
  return text.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : <Fragment key={i}>{part}</Fragment>));
}

function PanelHead({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <Group className="panel-head" justify="space-between" wrap="nowrap">
      {children}
      <CloseButton size="lg" onClick={onClose} aria-label="Close" />
    </Group>
  );
}

function ResultRow({
  label,
  onClick,
  children,
  action,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <li>
      <UnstyledButton className="result" onClick={onClick}>
        <Text component="span" size="xs" fw={700} c="var(--accent)" tt="uppercase" className="result-ref">
          {label}
        </Text>
        <span className="result-text">{children}</span>
      </UnstyledButton>
      {action}
    </li>
  );
}

function SearchPanel({
  panel,
  onFilter,
  onClose,
  onGo,
  onInsert,
}: {
  panel: Extract<Panel, { kind: 'search' }>;
  onFilter: (t?: 'OT' | 'NT') => void;
  onClose: () => void;
  onGo: (book: number, chapter: number, verse: number) => void;
  onInsert?: (refs: Ref[]) => void;
}) {
  const { result, query, testament } = panel;
  return (
    <div className="panel">
      <PanelHead onClose={onClose}>
        <Stack gap={8} style={{ flex: 1, minWidth: 0 }}>
          <Text size="sm" truncate>
            <b>{result.total.toLocaleString()}</b> {result.total === 1 ? 'verse' : 'verses'}{' '}
            <Text span c="dimmed" inherit>
              for “{query}”
            </Text>
          </Text>
          <SegmentedControl
            size="xs"
            value={testament ?? 'all'}
            onChange={(v) => onFilter(v === 'all' ? undefined : (v as 'OT' | 'NT'))}
            data={[
              { value: 'all', label: 'All' },
              { value: 'OT', label: 'Old Testament' },
              { value: 'NT', label: 'New Testament' },
            ]}
          />
        </Stack>
      </PanelHead>
      {result.total === 0 && (
        <Text c="dimmed" ta="center" p="xl">
          No verses found. Try fewer words, or end a word with * to match more forms (e.g. <em>forgiv*</em>).
        </Text>
      )}
      <ol className="results">
        {result.verses.map((v) => (
          <ResultRow
            key={v.key}
            label={formatRef(v, true)}
            onClick={() => onGo(v.book, v.chapter, v.verse)}
            action={
              onInsert && (
                <Tooltip label="Add to note">
                  <ActionIcon onClick={() => onInsert([v])} aria-label={`Add ${formatRef(v)} to note`}>
                    <NotebookPen size={18} />
                  </ActionIcon>
                </Tooltip>
              )
            }
          >
            {highlightMatches(v.text, query)}
          </ResultRow>
        ))}
      </ol>
      {result.total > result.verses.length && (
        <Text c="dimmed" ta="center" size="sm" p="md">
          Showing the first {result.verses.length}. Add words to narrow the search.
        </Text>
      )}
    </div>
  );
}

function SavedPanel({ onGo, onClose }: { onGo: (b: number, c: number, v: number) => void; onClose: () => void }) {
  const [tab, setTab] = useState<'bookmarks' | 'highlights'>('bookmarks');
  const bookmarks = useLiveQuery(() => db.bookmarks.orderBy('createdAt').reverse().toArray(), []);
  const highlights = useLiveQuery(() => db.highlights.toArray(), []);

  const sortedHighlights = useMemo(
    () =>
      (highlights ?? [])
        .map((h) => ({ ...h, ...parseKey(h.key) }))
        .sort((a, b) => a.book - b.book || a.chapter - b.chapter || a.verse - b.verse),
    [highlights],
  );

  const snippet = (b: number, c: number, v: number) => getPassage({ book: b, chapter: c, verse: v })[0]?.text ?? '';

  return (
    <div className="panel">
      <PanelHead onClose={onClose}>
        <SegmentedControl
          value={tab}
          onChange={(v) => setTab(v as typeof tab)}
          data={[
            { value: 'bookmarks', label: 'Bookmarks' },
            { value: 'highlights', label: 'Highlights' },
          ]}
        />
      </PanelHead>
      {tab === 'bookmarks' ? (
        bookmarks?.length === 0 ? (
          <Text c="dimmed" ta="center" p="xl">
            No bookmarks yet. Tap a verse, then the bookmark button.
          </Text>
        ) : (
          <ol className="results">
            {bookmarks?.map((bm) => {
              const k = parseKey(bm.key);
              return (
                <ResultRow
                  key={bm.key}
                  label={bm.label}
                  onClick={() => onGo(k.book, k.chapter, k.verse)}
                  action={
                    <ActionIcon color="red" onClick={() => db.bookmarks.delete(bm.key)} aria-label={`Delete bookmark ${bm.label}`}>
                      <Trash2 size={18} />
                    </ActionIcon>
                  }
                >
                  {snippet(k.book, k.chapter, k.verse)}
                </ResultRow>
              );
            })}
          </ol>
        )
      ) : sortedHighlights.length === 0 ? (
        <Text c="dimmed" ta="center" p="xl">
          No highlights yet. Tap a verse, then pick a colour.
        </Text>
      ) : (
        <ol className="results">
          {sortedHighlights.map((h) => (
            <ResultRow
              key={h.key}
              label={formatRef({ book: h.book, chapter: h.chapter, verse: h.verse }, true)}
              onClick={() => onGo(h.book, h.chapter, h.verse)}
            >
              <span className={`hl-${h.color}`}>{snippet(h.book, h.chapter, h.verse)}</span>
            </ResultRow>
          ))}
        </ol>
      )}
    </div>
  );
}
