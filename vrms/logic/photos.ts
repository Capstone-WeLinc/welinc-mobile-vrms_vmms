// VRMS spec 0035, AC-12 and AC-13: the photo rules the phone decides before any upload

export type PhotoGroup = 'BEFORE' | 'AFTER';

/** Longest side of the file the phone uploads, and its JPEG quality (AC-12). */
export const PHOTO_MAX_SIDE = 2048;
export const PHOTO_QUALITY = 0.8;

/** AC-12: Before while the ticket is Assigned (work not started), After once work has started. */
export function photoGroupFor(workStartedAt: string | null): PhotoGroup {
  return workStartedAt ? 'AFTER' : 'BEFORE';
}

const EXIF_DATE = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/;
const EXIF_OFFSET = /^([+-])(\d{2}):(\d{2})$/;

/**
 * AC-12: when the photo was taken, as ISO UTC. The EXIF `DateTimeOriginal` when the file has a
 * readable one (with `OffsetTimeOriginal` when present, else the phone's own time zone), else
 * the moment the camera or gallery returned it.
 */
export function photoTakenAt(exif: Record<string, unknown> | null | undefined, returnedAt: Date): string {
  const raw = exif?.DateTimeOriginal;
  const match = typeof raw === 'string' ? EXIF_DATE.exec(raw) : null;
  if (!match) return returnedAt.toISOString();
  const [, y, mo, d, h, mi, s] = match.map(Number);
  const offset = typeof exif?.OffsetTimeOriginal === 'string' ? EXIF_OFFSET.exec(exif.OffsetTimeOriginal) : null;
  let at: Date;
  if (offset) {
    const sign = offset[1] === '-' ? -1 : 1;
    const minutes = sign * (Number(offset[2]) * 60 + Number(offset[3]));
    at = new Date(Date.UTC(y, mo - 1, d, h, mi, s) - minutes * 60_000);
  } else {
    at = new Date(y, mo - 1, d, h, mi, s);
  }
  // A camera with a wrong clock: a date in the future or unreadable falls back to now
  if (Number.isNaN(at.getTime()) || at.getTime() > returnedAt.getTime() + 60_000) {
    return returnedAt.toISOString();
  }
  return at.toISOString();
}

/** AC-12: the resize that brings the long side down to the limit, or null when it already fits. */
export function photoResize(
  width: number,
  height: number,
  maxSide: number = PHOTO_MAX_SIDE,
): { width: number } | { height: number } | null {
  if (width <= maxSide && height <= maxSide) return null;
  return width >= height ? { width: maxSide } : { height: maxSide };
}

/**
 * Build 5, R14: the stored photos as this phone's waiting changes leave them, so a move or a remove
 * shows at once in the viewer and on the ticket. A change the server refuses leaves the waiting
 * rows (it turns Not applied), so the photo comes back as it was by itself.
 */
export function withWaitingPhotoChanges<T extends { id: string; kind: string }>(
  photos: T[],
  waiting: readonly { kind: string; payload: string; created_at: string }[],
): T[] {
  const changes = waiting
    .filter((row) => row.kind === 'photo.move' || row.kind === 'photo.remove')
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  if (changes.length === 0) return photos;
  let result = photos;
  for (const row of changes) {
    let payload: { attachmentId?: unknown; kind?: unknown };
    try {
      payload = JSON.parse(row.payload) as typeof payload;
    } catch {
      continue;
    }
    if (typeof payload.attachmentId !== 'string') continue;
    const id = payload.attachmentId;
    if (row.kind === 'photo.remove') result = result.filter((photo) => photo.id !== id);
    else if (typeof payload.kind === 'string') {
      const kind = payload.kind;
      result = result.map((photo) => (photo.id === id ? { ...photo, kind } : photo));
    }
  }
  return result;
}

/**
 * A signed photo link changes on every list read (a new signature), and swapping an Image's
 * source on Android blanks it while the new one loads, sometimes for good (R4). The link already
 * shown is kept while it points at the same file and stays valid for another minute; `se` is the
 * expiry of an Azure SAS link. A link without an expiry, or a new file, is taken as given.
 */
export function keepSignedLink(shown: string | null | undefined, next: string, now: number): string {
  if (!shown || shown === next) return next;
  const [shownPath, shownQuery = ''] = shown.split('?');
  const [nextPath] = next.split('?');
  if (shownPath !== nextPath) return next;
  const expiry = new URLSearchParams(shownQuery).get('se');
  const until = expiry ? Date.parse(expiry) : NaN;
  return Number.isFinite(until) && until - now > 60_000 ? shown : next;
}

/**
 * QA (offline Start): a photo of `group` is on the server, so the move rule it meets no longer
 * blocks. Used when the ticket read after an upload fails; the server still checks the move.
 */
export function withPhotoSent<T extends { moves?: { blockedBy?: string | null }[] }>(ticket: T, group: PhotoGroup): T {
  const need = group === 'BEFORE' ? 'beforePhoto' : 'afterPhoto';
  if (!ticket.moves?.some((move) => move.blockedBy === need)) return ticket;
  return { ...ticket, moves: ticket.moves.map((move) => (move.blockedBy === need ? { ...move, blockedBy: null } : move)) };
}

/** Stored photos per group, for the move rule: the server's photos count as much as queued ones. */
export function storedPhotoCounts(before: readonly unknown[], after: readonly unknown[]): Record<PhotoGroup, number> {
  return { BEFORE: before.length, AFTER: after.length };
}
