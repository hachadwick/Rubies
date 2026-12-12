import { describe, expect, it } from 'vitest';
import type { Note, Prayer, Tombstone } from '../db';
import { emptySyncData, findConflicts, heldChanges, holdConflicts, localChanges, mergeSyncData, nextBases, sameData, type SyncData } from './merge';

const note = (id: string, updatedAt: number, title = id): Note => ({
  id,
  title,
  date: '2026-11-18',
  speaker: '',
  church: '',
  passage: '',
  bodyHtml: '',
  bodyText: '',
  ink: [],
  verseKeys: [],
  createdAt: 1,
  updatedAt,
});
const tomb = (table: Tombstone['table'], id: string, deletedAt: number): Tombstone => ({ key: `${table}:${id}`, table, id, deletedAt });
const data = (p: Partial<SyncData>): SyncData => ({ ...emptySyncData(), ...p });

describe('mergeSyncData', () => {
  it('combines notes from both sides', () => {
    const m = mergeSyncData(data({ notes: [note('a', 1)] }), data({ notes: [note('b', 1)] }));
    expect(m.notes.map((n) => n.id).sort()).toEqual(['a', 'b']);
  });

  it('keeps the most recently changed copy', () => {
    const m = mergeSyncData(data({ notes: [note('a', 5, 'mine')] }), data({ notes: [note('a', 9, 'theirs')] }));
    expect(m.notes).toHaveLength(1);
    expect(m.notes[0].title).toBe('theirs');
    const m2 = mergeSyncData(data({ notes: [note('a', 9, 'mine')] }), data({ notes: [note('a', 5, 'theirs')] }));
    expect(m2.notes[0].title).toBe('mine');
  });

  it('removes something deleted on another device', () => {
    const m = mergeSyncData(data({ notes: [note('a', 5)] }), data({ tombstones: [tomb('notes', 'a', 10)] }));
    expect(m.notes).toHaveLength(0);
    expect(m.tombstones).toHaveLength(1);
  });

  it('keeps something edited after it was deleted elsewhere', () => {
    const m = mergeSyncData(data({ notes: [note('a', 20)] }), data({ tombstones: [tomb('notes', 'a', 10)] }));
    expect(m.notes).toHaveLength(1);
  });

  it('does not bring back something deleted here', () => {
    const m = mergeSyncData(data({ tombstones: [tomb('highlights', '1:1:1', 10)] }), data({
      highlights: [{ key: '1:1:1', color: 'yellow', createdAt: 5 }],
    }));
    expect(m.highlights).toHaveLength(0);
  });

  it('handles an empty or older cloud file', () => {
    const m = mergeSyncData(data({ notes: [note('a', 1)] }), { notes: [] } as unknown as SyncData);
    expect(m.notes).toHaveLength(1);
  });
});

describe('localChanges and sameData', () => {
  it('lists what to add, update and remove on this device', () => {
    const local = data({ notes: [note('a', 1), note('b', 1), note('c', 1)] });
    const merged = data({ notes: [note('a', 1), note('b', 2), note('d', 1)], tombstones: [tomb('notes', 'c', 3)] });
    const c = localChanges(local, merged);
    expect(c.notes.put.map((n) => (n as Note).id).sort()).toEqual(['b', 'd']);
    expect(c.notes.remove).toEqual(['c']);
    expect(c.tombstones).toHaveLength(1);
  });

  it('spots when nothing needs uploading', () => {
    const a = data({ notes: [note('a', 1)], tombstones: [tomb('notes', 'x', 2)] });
    expect(sameData(a, data({ notes: [note('a', 1)], tombstones: [tomb('notes', 'x', 2)] }))).toBe(true);
    expect(sameData(a, data({ notes: [note('a', 2)], tombstones: [tomb('notes', 'x', 2)] }))).toBe(false);
    expect(sameData(a, data({ notes: [note('a', 1)] }))).toBe(false);
  });
});

describe('notes changed on two devices', () => {
  const edited = (id: string, updatedAt: number, bodyText: string) => ({ ...note(id, updatedAt), bodyHtml: `<p>${bodyText}</p>`, bodyText });

  it('finds a note changed here and elsewhere since the last sync, even when this copy looks older', () => {
    const local = data({ notes: [edited('a', 20, 'offline edit')] });
    const remote = data({ notes: [edited('a', 30, 'other device')] });
    const c = findConflicts(local, remote, { 'notes:a': 10 });
    expect(c.map((x) => [x.id, x.local.bodyText, x.remote?.bodyText])).toEqual([['a', 'offline edit', 'other device']]);
  });

  it('is no conflict when only one side changed, or nothing differs, or the note never synced here', () => {
    const remote = data({ notes: [edited('a', 10, 'same')] });
    expect(findConflicts(data({ notes: [edited('a', 20, 'mine')] }), remote, { 'notes:a': 10 })).toEqual([]); // only here
    expect(findConflicts(data({ notes: [edited('a', 10, 'same')] }), data({ notes: [edited('a', 30, 'x')] }), { 'notes:a': 10 })).toEqual([]); // only there
    expect(findConflicts(data({ notes: [edited('a', 20, 'x')] }), data({ notes: [edited('a', 30, 'x')] }), { 'notes:a': 10 })).toEqual([]); // same words
    expect(findConflicts(data({ notes: [edited('a', 20, 'mine')] }), data({ notes: [edited('a', 30, 'x')] }), {})).toEqual([]); // no agreed version
  });

  it('finds a note changed here but deleted elsewhere since the last sync', () => {
    const c = findConflicts(data({ notes: [edited('a', 20, 'mine')] }), data({ tombstones: [tomb('notes', 'a', 30)] }), { 'notes:a': 10 });
    expect(c).toHaveLength(1);
    expect(c[0].remote).toBeNull();
    expect(c[0].deletedAt).toBe(30);
  });

  it('holds a conflicted note: neither copy is overwritten, and its agreed version stays put', () => {
    const local = data({ notes: [edited('a', 20, 'offline edit'), note('b', 1)] });
    const remote = data({ notes: [edited('a', 30, 'other device'), note('b', 2)] });
    const bases = { 'notes:a': 10, 'notes:b': 1 };
    const conflicts = findConflicts(local, remote, bases);
    const merged = mergeSyncData(holdConflicts(local, conflicts), remote);
    expect(merged.notes.find((n) => n.id === 'a')?.bodyText).toBe('other device'); // the cloud keeps its copy
    const c = heldChanges(localChanges(local, merged), conflicts);
    expect(c.notes.put.map((n) => (n as Note).id)).toEqual(['b']); // this device keeps its copy of a
    expect(nextBases(merged, bases, conflicts)).toEqual({ 'notes:a': 10, 'notes:b': 2 });
  });
});

describe('prayer requests changed on two devices', () => {
  const prayer = (id: string, updatedAt: number, text: string, extra: Partial<Prayer> = {}): Prayer => ({ id, text, createdAt: 1, updatedAt, ...extra });

  it('finds a request changed here and elsewhere since the last sync', () => {
    const c = findConflicts(data({ prayers: [prayer('p', 20, 'mine')] }), data({ prayers: [prayer('p', 30, 'theirs')] }), { 'prayers:p': 10 });
    expect(c.map((x) => [x.table, x.id])).toEqual([['prayers', 'p']]);
  });

  it('does not count a reminder being shown as a change worth asking about', () => {
    const c = findConflicts(
      data({ prayers: [prayer('p', 20, 'same', { remindedOn: '2026-12-01' })] }),
      data({ prayers: [prayer('p', 30, 'same', { remindedOn: '2026-12-02' })] }),
      { 'prayers:p': 10 },
    );
    expect(c).toEqual([]);
  });

  it('holds a conflicted request without touching notes', () => {
    const local = data({ prayers: [prayer('p', 20, 'mine')], notes: [note('a', 1)] });
    const remote = data({ prayers: [prayer('p', 30, 'theirs')], notes: [note('a', 2)] });
    const bases = { 'prayers:p': 10, 'notes:a': 1 };
    const conflicts = findConflicts(local, remote, bases);
    const merged = mergeSyncData(holdConflicts(local, conflicts), remote);
    const c = heldChanges(localChanges(local, merged), conflicts);
    expect(c.prayers.put).toEqual([]);
    expect(c.notes.put.map((n) => (n as Note).id)).toEqual(['a']);
    expect(nextBases(merged, bases, conflicts)).toEqual({ 'prayers:p': 10, 'notes:a': 2 });
  });
});
