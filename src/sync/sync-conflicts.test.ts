import 'fake-indexeddb/auto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Note, Prayer, Tombstone } from '../db';

/**
 * A note edited on this device while it was offline, and on another device in the meantime: the sync holds it and
 * asks, instead of keeping whichever copy has the later time. Runs against a pretend Google Drive; the "other
 * device" changes the sync file directly.
 */

const files = new Map<string, { name: string; data: unknown }>();
let n = 0;

vi.mock('./google', async (orig) => {
  const real = await orig<typeof import('./google')>();
  const put = (id: string | null, name: string, data: unknown) => {
    const key = id ?? `f${++n}`;
    files.set(key, { name, data: JSON.parse(JSON.stringify(data)) });
    return key;
  };
  return {
    ...real,
    syncSupported: () => true,
    findSyncFile: async () => [...files].find(([, f]) => f.name === 'rubies-sync.json')?.[0] ?? null,
    downloadSyncFile: async (_t: string, id: string) => {
      if (!files.has(id)) throw new real.GoogleError('gone', 404);
      return files.get(id)!.data;
    },
    uploadSyncFile: async (_t: string, id: string | null, data: unknown) => put(id, 'rubies-sync.json', data),
    uploadFile: async (_t: string, id: string | null, name: string, data: unknown) => put(id, name, data),
    deleteFile: async (_t: string, id: string) => void files.delete(id),
  };
});

let sync: typeof import('./sync');
let dbm: typeof import('../db');

beforeAll(async () => {
  const store = new Map<string, string>([
    ['rubies.sync', JSON.stringify({ account: { email: 'test@example.com', name: 'Test' } })],
    ['rubies.syncToken', JSON.stringify({ accessToken: 'token', expiresAt: Date.now() + 3600_000 })],
  ]);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true });
  sync = await import('./sync');
  dbm = await import('../db');
});

type File = { notes: Note[]; prayers: Prayer[]; tombstones: Tombstone[] };
const cloud = () => [...files.values()].find((f) => f.name === 'rubies-sync.json')!.data as File;
const cloudNote = (id: string) => cloud().notes.find((x) => x.id === id);
const note = (id: string, updatedAt: number, bodyText: string): Note => ({
  id,
  title: id,
  date: '2026-12-01',
  speaker: '',
  church: '',
  passage: '',
  bodyHtml: `<p>${bodyText}</p>`,
  bodyText,
  ink: [],
  verseKeys: [],
  createdAt: 1,
  updatedAt,
});

/** Another device changing the note in the cloud. */
function otherDeviceEdits(id: string, updatedAt: number, bodyText: string) {
  const f = cloud();
  f.notes = f.notes.map((x) => (x.id === id ? { ...x, updatedAt, bodyText, bodyHtml: `<p>${bodyText}</p>` } : x));
}
function otherDeviceDeletes(id: string, deletedAt: number) {
  const f = cloud();
  f.notes = f.notes.filter((x) => x.id !== id);
  f.tombstones = [...f.tombstones, { key: `notes:${id}`, table: 'notes', id, deletedAt }];
}

/** Sets up: the note synced everywhere, then edited here "offline" with an earlier time than the other device's edit. */
async function conflictOn(id: string) {
  const { db } = dbm;
  await db.notes.put(note(id, 1000, 'first draft'));
  await sync.syncNow();
  await db.notes.put(note(id, 2000, 'offline edit'));
  otherDeviceEdits(id, 3000, 'other device');
  await sync.syncNow();
}

const conflicts = () => sync.getSyncState().conflicts ?? [];

describe('a note changed on two devices', () => {
  beforeEach(async () => {
    await sync.syncNow(); // settle anything left from the last test
  });

  it('is held and asked about, not settled by the later time', async () => {
    await conflictOn('n1');
    expect(conflicts().map((c) => c.id)).toEqual(['n1']);
    expect((await dbm.db.notes.get('n1'))?.bodyText).toBe('offline edit'); // not overwritten here
    expect(cloudNote('n1')?.bodyText).toBe('other device'); // nor in the cloud
    await sync.syncNow();
    expect(conflicts().map((c) => c.id)).toEqual(['n1']); // still waiting
  });

  it("keeps this device's copy when chosen, though it's older", async () => {
    await sync.resolveConflict('notes:n1', 'mine');
    expect(conflicts()).toEqual([]);
    expect((await dbm.db.notes.get('n1'))?.bodyText).toBe('offline edit');
    expect(cloudNote('n1')?.bodyText).toBe('offline edit');
  });

  it("takes the cloud's copy when chosen", async () => {
    await conflictOn('n2');
    await sync.resolveConflict('notes:n2', 'cloud');
    expect(conflicts()).toEqual([]);
    expect((await dbm.db.notes.get('n2'))?.bodyText).toBe('other device');
    expect(cloudNote('n2')?.bodyText).toBe('other device');
  });

  it('keeps both, as two notes', async () => {
    await conflictOn('n3');
    await sync.resolveConflict('notes:n3', 'both');
    expect(conflicts()).toEqual([]);
    expect((await dbm.db.notes.get('n3'))?.bodyText).toBe('other device');
    const copy = cloud().notes.find((x) => x.title === 'n3 (copy from this device)');
    expect(copy?.bodyText).toBe('offline edit');
  });

  it('asks before letting a deletion elsewhere remove an edit made here', async () => {
    const { db } = dbm;
    await db.notes.put(note('n4', 1000, 'first draft'));
    await sync.syncNow();
    await db.notes.put(note('n4', 2000, 'offline edit'));
    otherDeviceDeletes('n4', 3000);
    await sync.syncNow();
    expect(conflicts().map((c) => [c.id, c.remote])).toEqual([['n4', null]]);
    expect((await db.notes.get('n4'))?.bodyText).toBe('offline edit');
    await sync.resolveConflict('notes:n4', 'mine');
    expect(cloudNote('n4')?.bodyText).toBe('offline edit'); // back in the cloud
  });

  it('still just syncs an offline edit when the other device left the note alone', async () => {
    const { db } = dbm;
    await db.notes.put(note('n5', 1000, 'first draft'));
    await sync.syncNow();
    await db.notes.put(note('n5', 2000, 'offline edit'));
    await sync.syncNow();
    expect(conflicts()).toEqual([]);
    expect(cloudNote('n5')?.bodyText).toBe('offline edit');
  });
});

describe('a prayer request changed on two devices', () => {
  const cloudPrayer = (id: string) => cloud().prayers.find((x) => x.id === id);

  async function prayerConflictOn(id: string) {
    const { db } = dbm;
    await db.prayers.put({ id, text: 'For Grandma', createdAt: 1, updatedAt: 1000 });
    await sync.syncNow();
    await db.prayers.put({ id, text: 'For Grandma: surgery Tuesday', createdAt: 1, updatedAt: 2000 });
    const f = cloud();
    f.prayers = f.prayers.map((x) => (x.id === id ? { ...x, text: 'For Grandma', answeredAt: 2500, updatedAt: 3000 } : x));
    await sync.syncNow();
  }

  it('is held and asked about', async () => {
    await prayerConflictOn('p1');
    expect(conflicts().map((c) => [c.table, c.id])).toEqual([['prayers', 'p1']]);
    expect((await dbm.db.prayers.get('p1'))?.text).toBe('For Grandma: surgery Tuesday');
    expect(cloudPrayer('p1')?.answeredAt).toBe(2500);
  });

  it("keeps this device's copy when chosen", async () => {
    await sync.resolveConflict('prayers:p1', 'mine');
    expect(conflicts()).toEqual([]);
    expect(cloudPrayer('p1')?.text).toBe('For Grandma: surgery Tuesday');
  });

  it('keeps both, as two requests', async () => {
    await prayerConflictOn('p2');
    await sync.resolveConflict('prayers:p2', 'both');
    expect(conflicts()).toEqual([]);
    expect((await dbm.db.prayers.get('p2'))?.answeredAt).toBe(2500);
    expect(cloud().prayers.filter((x) => x.id !== 'p1' && x.id !== 'p2' && x.text === 'For Grandma: surgery Tuesday')).toHaveLength(1); // the copy
  });
});
