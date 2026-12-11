import { Directory, File, Paths } from 'expo-file-system';

import { runLimited } from '../sync/runLimited';

// QA (offline photos): a saved copy of each stored ticket photo's thumbnail, so the photos the
// server already has still show without a connection. The links the server gives are signed and
// change on every read, so the image cache never matches them offline. One file per attachment id
// in the documents folder (the system never clears it); `clearUserData` deletes the folder.

const DIR = 'vrms-photos';
const PARALLEL = 3;

export function photoFileDirectory(): Directory {
  return new Directory(Paths.document, DIR);
}

function fileFor(id: string): File {
  return new File(photoFileDirectory(), `${id}.jpg`);
}

/** The saved copy's uri, or null when this phone has none. */
export function localPhotoUri(id: string): string | null {
  try {
    const file = fileFor(id);
    return file.exists && (file.size ?? 0) > 0 ? file.uri : null;
  } catch {
    return null;
  }
}

/** Saves the photos not saved yet (the thumbnail, else the photo). A failed one is tried on the next read. */
export async function keepPhotoFiles(photos: { id: string; url: string; thumbnailUrl: string | null }[]): Promise<void> {
  const missing = photos.filter((photo) => !localPhotoUri(photo.id));
  if (missing.length === 0) return;
  const dir = photoFileDirectory();
  if (!dir.exists) dir.create({ intermediates: true });
  await runLimited(missing, PARALLEL, async (photo) => {
    try {
      await File.downloadFileAsync(photo.thumbnailUrl ?? photo.url, fileFor(photo.id), { idempotent: true });
    } catch {
      // Left for the next read; the photo still shows from its link while online
    }
  });
}

/** Sign out: every saved photo goes. */
export function clearPhotoFiles(): void {
  try {
    const dir = photoFileDirectory();
    if (dir.exists) dir.delete();
  } catch {
    // A folder the system already cleared
  }
}
