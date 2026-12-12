import type { Bookmark, Highlight, LibraryBook, Note, Prayer, SyncedTable, Tombstone } from '../db';

/** Everything that syncs: the tables plus the deletions. (Library books here are the list; their text is separate.) */
export interface SyncData {
  notes: Note[];
  highlights: Highlight[];
  bookmarks: Bookmark[];
  prayers: Prayer[];
  libraryBooks: LibraryBook[];
  libraryHighlights: Highlight[];
  libraryBookmarks: Bookmark[];
  tombstones: Tombstone[];
}

type Rec = Note | Highlight | Bookmark | Prayer | LibraryBook;

/** Each record's id, and the time that decides which copy is newer. */
const KEYS: Record<SyncedTable, { id: (r: Rec) => string; version: (r: Rec) => number }> = {
  notes: { id: (r) => (r as Note).id, version: (r) => (r as Note).updatedAt ?? 0 },
  prayers: { id: (r) => (r as Prayer).id, version: (r) => (r as Prayer).updatedAt ?? 0 },
  libraryBooks: { id: (r) => (r as LibraryBook).id, version: (r) => (r as LibraryBook).updatedAt ?? 0 },
  // Highlights and bookmarks are replaced, not edited, so when they were made is their version.
  highlights: { id: (r) => (r as Highlight).key, version: (r) => (r as Highlight).createdAt ?? 0 },
  bookmarks: { id: (r) => (r as Bookmark).key, version: (r) => (r as Bookmark).createdAt ?? 0 },
  libraryHighlights: { id: (r) => (r as Highlight).key, version: (r) => (r as Highlight).createdAt ?? 0 },
  libraryBookmarks: { id: (r) => (r as Bookmark).key, version: (r) => (r as Bookmark).createdAt ?? 0 },
};

const TABLES = Object.keys(KEYS) as SyncedTable[];

/**
 * Combines this device's data with the copy in the cloud.
 * - The same note (or prayer, highlight, bookmark) on both: the most recently changed copy wins.
 * - Deleted on one device: it stays deleted, unless it was changed somewhere after it was deleted.
 */
export function mergeSyncData(local: SyncData, remote: SyncData): SyncData {
  const tombs = new Map<string, Tombstone>();
  for (const t of [...(local.tombstones ?? []), ...(remote.tombstones ?? [])]) {
    const had = tombs.get(t.key);
    if (!had || had.deletedAt < t.deletedAt) tombs.set(t.key, t);
  }

  const out = { tombstones: [...tombs.values()] } as SyncData;
  for (const table of TABLES) {
    const { id, version } = KEYS[table];
    const byId = new Map<string, Rec>();
    for (const r of [...((local[table] ?? []) as Rec[]), ...((remote[table] ?? []) as Rec[])]) {
      const had = byId.get(id(r));
      if (!had || version(had) < version(r)) byId.set(id(r), r);
    }
    (out as unknown as Record<SyncedTable, Rec[]>)[table] = [...byId.values()].filter((r) => {
      const t = tombs.get(`${table}:${id(r)}`);
      return !t || t.deletedAt < version(r);
    });
  }
  return out;
}

/** What has to change on this device to match the merged data. */
export function localChanges(local: SyncData, merged: SyncData) {
  const changes = {} as Record<SyncedTable, { put: Rec[]; remove: string[] }>;
  for (const table of TABLES) {
    const { id, version } = KEYS[table];
    const mine = new Map(((local[table] ?? []) as Rec[]).map((r) => [id(r), r]));
    const theirs = new Map(((merged[table] ?? []) as Rec[]).map((r) => [id(r), r]));
    changes[table] = {
      put: [...theirs.values()].filter((r) => {
        const m = mine.get(id(r));
        return !m || version(m) !== version(r);
      }),
      remove: [...mine.keys()].filter((k) => !theirs.has(k)),
    };
  }
  const knownTombs = new Map(local.tombstones.map((t) => [t.key, t.deletedAt]));
  const tombstones = merged.tombstones.filter((t) => knownTombs.get(t.key) !== t.deletedAt);
  return { ...changes, tombstones };
}

/** True when two copies hold the same records at the same versions (so nothing needs uploading). */
export function sameData(a: SyncData, b: SyncData): boolean {
  for (const table of TABLES) {
    const { id, version } = KEYS[table];
    const as = (a[table] ?? []) as Rec[];
    const bs = (b[table] ?? []) as Rec[];
    if (as.length !== bs.length) return false;
    const bv = new Map(bs.map((r) => [id(r), version(r)]));
    if (as.some((r) => bv.get(id(r)) !== version(r))) return false;
  }
  const bt = new Map((b.tombstones ?? []).map((t) => [t.key, t.deletedAt]));
  return a.tombstones.length === bt.size && a.tombstones.every((t) => bt.get(t.key) === t.deletedAt);
}

export const emptySyncData = (): SyncData => ({
  notes: [],
  highlights: [],
  bookmarks: [],
  prayers: [],
  libraryBooks: [],
  libraryHighlights: [],
  libraryBookmarks: [],
  tombstones: [],
});

// --- Notes changed on two devices -------------------------------------------------------------------------------

/**
 * For each note, the version this device last agreed on with the cloud ("notes:id" → updatedAt). With it, a sync
 * can tell "changed here", "changed elsewhere" and "changed in both places" apart, instead of trusting whichever
 * copy's clock says is newer. A device that was offline (or whose clock is off) can have the copy the person wants
 * and still look older.
 */
export type SyncBases = Record<string, number>;

/** A note changed on this device and, since the last sync, changed (or deleted) on another device too. */
export interface SyncConflict {
  key: string;
  id: string;
  /** This device's copy. */
  local: Note;
  /** The cloud's copy; null when another device deleted it. */
  remote: Note | null;
  /** When it was deleted elsewhere, if it was. */
  deletedAt?: number;
}

/** Whether two copies of a note say the same thing (so an edit "conflict" with no real difference is no conflict). */
export function sameNoteContent(a: Note, b: Note): boolean {
  return (
    a.title === b.title &&
    (a.kind ?? 'sermon') === (b.kind ?? 'sermon') &&
    a.date === b.date &&
    a.speaker === b.speaker &&
    a.church === b.church &&
    a.passage === b.passage &&
    a.bodyHtml === b.bodyHtml &&
    JSON.stringify(a.ink ?? []) === JSON.stringify(b.ink ?? [])
  );
}

/**
 * Notes where picking the newer copy by its time could quietly throw away someone's work: changed on this device
 * since the last sync, and changed differently (or deleted) in the cloud since then too. A note this device has
 * never synced has no agreed version, so it's merged as usual.
 */
export function findConflicts(local: SyncData, remote: SyncData, bases: SyncBases): SyncConflict[] {
  const theirs = new Map((remote.notes ?? []).map((n) => [n.id, n]));
  const theirTombs = new Map((remote.tombstones ?? []).map((t) => [t.key, t.deletedAt]));
  const out: SyncConflict[] = [];
  for (const mine of local.notes ?? []) {
    const key = `notes:${mine.id}`;
    const base = bases[key];
    if (base === undefined || mine.updatedAt === base) continue; // not changed here since the last sync
    const r = theirs.get(mine.id);
    if (r) {
      if (r.updatedAt !== base && r.updatedAt !== mine.updatedAt && !sameNoteContent(mine, r)) {
        out.push({ key, id: mine.id, local: mine, remote: r });
      }
    } else {
      const deletedAt = theirTombs.get(key);
      if (deletedAt !== undefined && deletedAt > base) out.push({ key, id: mine.id, local: mine, remote: null, deletedAt });
    }
  }
  return out;
}

/**
 * This device's data with each conflicted note set aside: the cloud's copy stands in for it (or it's left out, if
 * deleted elsewhere), so the merge neither uploads this device's copy nor counts it as newer. Applying the merge
 * must then leave those notes alone here until the person chooses (see heldChanges).
 */
export function holdConflicts(local: SyncData, conflicts: SyncConflict[]): SyncData {
  if (!conflicts.length) return local;
  const held = new Map(conflicts.map((c) => [c.id, c]));
  const notes: Note[] = [];
  for (const n of local.notes) {
    const c = held.get(n.id);
    if (!c) notes.push(n);
    else if (c.remote) notes.push(c.remote);
  }
  return { ...local, notes };
}

/** Takes the conflicted notes out of what localChanges would change on this device. */
export function heldChanges<C extends ReturnType<typeof localChanges>>(c: C, conflicts: SyncConflict[]): C {
  if (!conflicts.length) return c;
  const ids = new Set(conflicts.map((x) => x.id));
  const keys = new Set(conflicts.map((x) => x.key));
  return {
    ...c,
    notes: {
      put: c.notes.put.filter((n) => !ids.has((n as Note).id)),
      remove: c.notes.remove.filter((id) => !ids.has(id)),
    },
    tombstones: c.tombstones.filter((t) => !keys.has(t.key)),
  };
}

/** The agreed versions after a sync: every note in the merged data, keeping the old ones for notes still undecided. */
export function nextBases(merged: SyncData, prev: SyncBases, conflicts: SyncConflict[]): SyncBases {
  const out: SyncBases = {};
  for (const n of merged.notes) out[`notes:${n.id}`] = n.updatedAt;
  for (const c of conflicts) {
    if (prev[c.key] !== undefined) out[c.key] = prev[c.key];
    else delete out[c.key];
  }
  return out;
}
