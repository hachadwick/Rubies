import Dexie from 'dexie';
import { useSyncExternalStore } from 'react';
import { db, FROM_SYNC, newId, SYNCED_TABLES, type Backup, type LibraryBook, type Note, type Prayer } from '../db';
import { applyBooks, fetchBooks, removeBookFiles, uploadNewBooks, type BookDrive } from './books';
import {
  deleteFile,
  downloadSyncFile,
  findSyncFile,
  getProfile,
  GoogleError,
  requestToken,
  revokeToken,
  syncSupported,
  uploadFile,
  uploadSyncFile,
  type Profile,
  type Token,
} from './google';
import {
  emptySyncData,
  findConflicts,
  heldChanges,
  holdConflicts,
  localChanges,
  mergeSyncData,
  nextBases,
  sameData,
  type SyncBases,
  type SyncConflict,
  type SyncData,
} from './merge';

/**
 * Keeps this device's notes, prayer list, highlights, bookmarks and Library books in step with a file in the
 * person's Google Drive (each book's text is a file of its own; see books.ts).
 *
 * Each sync downloads the file, merges it with what's on this device (see merge.ts), applies the result here and
 * uploads it if anything changed. It runs when the app opens, a few seconds after each change, when the app comes
 * back to the foreground, when the internet comes back, and every few minutes while open.
 *
 * Google's sign-in lasts about an hour. After that, syncing pauses (nothing is lost; changes wait on the device)
 * until the person taps Reconnect, because Google's window can only be opened from a tap.
 *
 * A note or prayer request changed on this device and on another one since they last synced (say, edited here while offline) isn't
 * settled by whose clock is later: it's held, untouched here and in the cloud, until the person chooses which copy
 * to keep (see findConflicts in merge.ts and ConflictDialog).
 */

export type SyncStatus = 'off' | 'idle' | 'syncing' | 'paused' | 'offline' | 'error';

export interface SyncState {
  status: SyncStatus;
  account?: Profile;
  lastSyncedAt?: number;
  error?: string;
  /** Paused because Google Drive access wasn't granted; reconnecting must show Google's consent screen again. */
  needsDriveAccess?: boolean;
  /** Notes and prayer requests changed both here and on another device, waiting for the person to choose. */
  conflicts?: SyncConflict[];
  /** The person chose "Decide later"; the notes stay held and the sync button still shows them. */
  conflictsHidden?: boolean;
}

const ACCOUNT_KEY = 'rubies.sync';
const TOKEN_KEY = 'rubies.syncToken';
const BASES_KEY = 'rubies.syncBases';

interface Stored {
  account?: Profile;
  lastSyncedAt?: number;
  fileId?: string | null;
}

function readJson<T>(key: string): T | undefined {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : undefined;
  } catch {
    return undefined;
  }
}
function writeJson(key: string, v: unknown) {
  try {
    if (v === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* private mode */
  }
}

let stored: Stored = readJson<Stored>(ACCOUNT_KEY) ?? {};
let token: Token | undefined = readJson<Token>(TOKEN_KEY);

const tokenValid = () => !!token && token.expiresAt - Date.now() > 60_000;

let state: SyncState = {
  status: !syncSupported() || !stored.account ? 'off' : tokenValid() ? 'idle' : 'paused',
  account: stored.account,
  lastSyncedAt: stored.lastSyncedAt,
};

const listeners = new Set<() => void>();
function set(patch: Partial<SyncState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
function save(patch: Partial<Stored>) {
  stored = { ...stored, ...patch };
  writeJson(ACCOUNT_KEY, stored);
}
function setToken(t: Token | undefined) {
  token = t;
  writeJson(TOKEN_KEY, t);
}

let bases: SyncBases = readJson<SyncBases>(BASES_KEY) ?? {};
function setBases(b: SyncBases) {
  bases = b;
  writeJson(BASES_KEY, Object.keys(b).length ? b : undefined);
}

/** Fired with the ids of notes whose copy here was replaced from the cloud, so an open note can reload. */
export const NOTES_REPLACED = 'rubies:notes-replaced';
function notesReplaced(ids: string[]) {
  if (ids.length && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(NOTES_REPLACED, { detail: ids }));
}

function setConflicts(conflicts: SyncConflict[]) {
  const before = new Set((state.conflicts ?? []).map((c) => c.key));
  const anyNew = conflicts.some((c) => !before.has(c.key));
  set({
    conflicts: conflicts.length ? conflicts : undefined,
    conflictsHidden: conflicts.length ? !!state.conflictsHidden && !anyNew : undefined,
  });
}

/** The sync state now (for code outside React). */
export const getSyncState = (): SyncState => state;

export function useSyncState(): SyncState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

// --- Syncing ----------------------------------------------------------------------------------------------------

async function readLocal(): Promise<SyncData> {
  const [notes, highlights, bookmarks, prayers, books, libraryHighlights, libraryBookmarks, tombstones] = await Promise.all([
    db.notes.toArray(),
    db.highlights.toArray(),
    db.bookmarks.toArray(),
    db.prayers.toArray(),
    db.libraryBooks.toArray(),
    db.libraryHighlights.toArray(),
    db.libraryBookmarks.toArray(),
    db.tombstones.toArray(),
  ]);
  // A book goes in the list once its text is in Drive (see uploadNewBooks).
  const libraryBooks = books.filter((b) => b.fileId);
  return { notes, highlights, bookmarks, prayers, libraryBooks, libraryHighlights, libraryBookmarks, tombstones };
}

function parseRemote(raw: unknown): SyncData {
  const b = raw as Partial<Backup> | null;
  if (b?.app !== 'rubies' || !Array.isArray(b.notes)) return emptySyncData();
  return {
    notes: b.notes,
    highlights: b.highlights ?? [],
    bookmarks: b.bookmarks ?? [],
    prayers: b.prayers ?? [],
    libraryBooks: b.libraryBooks ?? [],
    libraryHighlights: b.libraryHighlights ?? [],
    libraryBookmarks: b.libraryBookmarks ?? [],
    tombstones: b.tombstones ?? [],
  };
}

function bookDrive(token: string): BookDrive {
  return {
    upload: (name, data) => uploadFile(token, null, name, data),
    download: (id) => downloadSyncFile(token, id),
    remove: (id) => deleteFile(token, id),
  };
}

/** Our own writes also fire Dexie's change event; changes landing just after a sync are ours, not the person's. */
let ignoreChangesUntil = 0;

async function applyLocal(local: SyncData, merged: SyncData, drive: BookDrive, conflicts: SyncConflict[]) {
  const c = heldChanges(localChanges(local, merged), conflicts);
  const any = SYNCED_TABLES.some((t) => c[t].put.length || c[t].remove.length) || c.tombstones.length;
  if (!any) return;
  // New books' text is downloaded first (it can't be fetched inside a database transaction).
  const books = await fetchBooks(drive, c.libraryBooks.put as LibraryBook[]);
  const tables = [
    db.notes,
    db.highlights,
    db.bookmarks,
    db.prayers,
    db.libraryBooks,
    db.librarySections,
    db.libraryHighlights,
    db.libraryBookmarks,
    db.tombstones,
  ];
  await db.transaction('rw', tables, async (tx) => {
    (tx as unknown as Record<string, unknown>)[FROM_SYNC] = true;
    for (const t of SYNCED_TABLES) {
      if (t === 'libraryBooks') continue;
      const table = db.table(t);
      if (c[t].put.length) await table.bulkPut(c[t].put);
      if (c[t].remove.length) await table.bulkDelete(c[t].remove);
    }
    await applyBooks(books, c.libraryBooks.remove);
    if (c.tombstones.length) await db.tombstones.bulkPut(c.tombstones);
  });
  ignoreChangesUntil = Date.now() + 1500;
  notesReplaced([...c.notes.put.map((n) => (n as { id: string }).id), ...c.notes.remove]);
}

async function runSync(): Promise<void> {
  if (!syncSupported() || !stored.account) return;
  if (!tokenValid()) return set({ status: 'paused', error: undefined });
  if (!navigator.onLine) return set({ status: 'offline', error: undefined });
  set({ status: 'syncing', error: undefined });
  const t = token!.accessToken;
  try {
    let fileId = stored.fileId ?? (await findSyncFile(t));
    let remoteRaw: unknown = null;
    if (fileId) {
      try {
        remoteRaw = await downloadSyncFile(t, fileId);
      } catch (e) {
        if (!(e instanceof GoogleError && e.status === 404)) throw e;
        fileId = await findSyncFile(t); // the saved id is stale
        remoteRaw = fileId ? await downloadSyncFile(t, fileId) : null;
      }
    }
    const remote = parseRemote(remoteRaw);
    const drive = bookDrive(t);
    if (await uploadNewBooks(drive)) ignoreChangesUntil = Date.now() + 1500;
    const local = await readLocal();
    const conflicts = findConflicts(local, remote, bases);
    const merged = mergeSyncData(holdConflicts(local, conflicts), remote);
    await applyLocal(local, merged, drive, conflicts);
    if (!fileId || !sameData(merged, remote)) {
      const file: Backup = { app: 'rubies', version: 1, exportedAt: new Date().toISOString(), ...merged };
      fileId = await uploadSyncFile(t, fileId, file);
    }
    // Books removed (here or on another device) no longer need their text in Drive.
    await removeBookFiles(drive, remote.libraryBooks, merged.libraryBooks);
    setBases(nextBases(merged, bases, conflicts));
    setConflicts(conflicts);
    const now = Date.now();
    save({ fileId, lastSyncedAt: now });
    set({ status: 'idle', lastSyncedAt: now });
  } catch (e) {
    if (e instanceof GoogleError && e.missingScope) {
      setToken(undefined);
      return set({ status: 'paused', error: undefined, needsDriveAccess: true });
    }
    if (e instanceof GoogleError && e.status === 401) {
      setToken(undefined);
      return set({ status: 'paused', error: undefined });
    }
    if (e instanceof GoogleError && e.status === 0) return set({ status: 'offline', error: undefined });
    set({ status: 'error', error: (e as Error).message });
  }
}

let running: Promise<void> | null = null;
let again = false;

/** Syncs now (or right after the sync that's already running). */
export function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await runSync();
    } while (again && state.status === 'idle');
  })().finally(() => {
    running = null;
  });
  return running;
}

// --- Choosing between two copies -------------------------------------------------------------------------------

/**
 * Settles a note or prayer request changed on two devices:
 * - 'mine' keeps this device's copy (and sends it to the cloud), even if the cloud's looks newer.
 * - 'cloud' takes the cloud's copy (or lets the deletion stand), replacing this device's.
 * - 'both' takes the cloud's copy and saves this device's as a separate note or request.
 */
export async function resolveConflict(key: string, choice: 'mine' | 'cloud' | 'both'): Promise<void> {
  const c = state.conflicts?.find((x) => x.key === key);
  if (!c) return;
  const table = db.table<Note | Prayer, string>(c.table);
  // The record as it is now (it may have been saved again since the sync that found the conflict).
  const current = (await table.get(c.id)) ?? c.local;
  const cloudVersion = c.remote ? c.remote.updatedAt : c.deletedAt!;

  if (choice === 'mine') {
    // Counting the cloud's copy as seen makes this one a plain change here, so the next sync sends it up.
    setBases({ ...bases, [key]: cloudVersion });
    await table.put({ ...current, updatedAt: Math.max(Date.now(), cloudVersion + 1) });
  } else {
    if (choice === 'both' && c.remote) {
      const now = Date.now();
      const copy =
        c.table === 'notes'
          ? { ...(current as Note), title: `${(current as Note).title.trim() || 'Untitled'} (copy from this device)` }
          : { ...current };
      await table.add({ ...copy, id: newId(), createdAt: now, updatedAt: now });
    }
    await db.transaction('rw', table, db.tombstones, async (tx) => {
      (tx as unknown as Record<string, unknown>)[FROM_SYNC] = true;
      if (c.remote) {
        await table.put(c.remote);
      } else {
        await table.delete(c.id);
        await db.tombstones.put({ key, table: c.table, id: c.id, deletedAt: c.deletedAt! });
      }
    });
    const next = { ...bases };
    if (c.remote) next[key] = c.remote.updatedAt;
    else delete next[key];
    setBases(next);
    if (c.table === 'notes') notesReplaced([c.id]);
  }
  setConflicts((state.conflicts ?? []).filter((x) => x.key !== key));
  await syncNow();
}

/** Hides the conflicts dialog for now ("Decide later"); the records stay held until the person chooses. */
export function hideConflicts() {
  set({ conflictsHidden: true });
}

/** Shows the conflicts dialog again (from the sync button). */
export function showConflicts() {
  set({ conflictsHidden: false });
}

// --- Signing in and out -----------------------------------------------------------------------------------------

/** Signs in with Google (from a tap) and syncs straight away. */
export async function signIn(): Promise<void> {
  set({ error: undefined });
  try {
    // `consent` so Google shows the Drive checkbox again if it was left unticked last time.
    const t = await requestToken({ prompt: 'select_account consent' });
    const account = await getProfile(t.accessToken);
    if (stored.account && stored.account.email !== account.email) {
      save({ fileId: undefined, lastSyncedAt: undefined });
      setBases({});
      setConflicts([]);
    }
    setToken(t);
    save({ account });
    set({ account, status: 'idle', lastSyncedAt: stored.lastSyncedAt, needsDriveAccess: false });
    await syncNow();
  } catch (e) {
    set({ error: (e as Error).message });
    throw e;
  }
}

/** After the hour-long sign-in runs out: get a fresh one (from a tap), usually without any questions. */
export async function reconnect(): Promise<void> {
  set({ error: undefined });
  try {
    const t = await requestToken({ prompt: state.needsDriveAccess ? 'consent' : '', loginHint: stored.account?.email });
    setToken(t);
    set({ status: 'idle', needsDriveAccess: false });
    await syncNow();
  } catch (e) {
    const missing = e instanceof GoogleError && e.missingScope;
    set({ status: 'paused', error: missing ? undefined : (e as Error).message, needsDriveAccess: missing || state.needsDriveAccess });
    throw e;
  }
}

/** Stops syncing on this device. The notes stay here, and the copy in Google Drive stays there. */
export async function signOut(): Promise<void> {
  const t = token?.accessToken;
  setToken(undefined);
  stored = {};
  writeJson(ACCOUNT_KEY, undefined);
  setBases({});
  set({ status: 'off', account: undefined, lastSyncedAt: undefined, error: undefined, conflicts: undefined, conflictsHidden: undefined });
  if (t) await revokeToken(t);
}

// --- When to sync -----------------------------------------------------------------------------------------------

let started = false;
let changeTimer: number | undefined;

/** Starts automatic syncing. Called once when the app opens. */
export function startSync() {
  if (started || !syncSupported()) return;
  started = true;

  Dexie.on('storagemutated', () => {
    if (state.status === 'off' || Date.now() < ignoreChangesUntil) return;
    window.clearTimeout(changeTimer);
    changeTimer = window.setTimeout(() => syncNow(), 4000);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - (state.lastSyncedAt ?? 0) > 30_000) syncNow();
    // Leaving the app: send pending changes now rather than waiting.
    if (document.visibilityState === 'hidden' && changeTimer) {
      window.clearTimeout(changeTimer);
      changeTimer = undefined;
      syncNow();
    }
  });
  window.addEventListener('online', () => syncNow());
  window.setInterval(() => {
    if (document.visibilityState === 'visible') syncNow();
  }, 5 * 60 * 1000);

  syncNow();
}
