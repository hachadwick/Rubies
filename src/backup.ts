import { exportBackup, markBackedUp } from './db';
import { saveFile } from './util';

/** Saves everything on this device (notes, prayer list, highlights, bookmarks, Library books) as one .json file. */
export async function saveBackup(): Promise<void> {
  const backup = await exportBackup();
  const stamp = new Date().toISOString().slice(0, 10);
  await saveFile(`rubies-backup-${stamp}.json`, JSON.stringify(backup), 'application/json');
  markBackedUp();
}
