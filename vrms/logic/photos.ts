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

/** AC-13: how a failed upload reads in its Not sent row. */
export function uploadFailureText(status: number | undefined, serverMessage: string | null): string {
  if (status === undefined) return "Not sent: you're offline or the connection dropped.";
  if (status === 409 && serverMessage) return serverMessage;
  if (status === 413) return 'Not sent: the photo is too large.';
  if (status === 403) return "Not sent: you can't add photos to this ticket now.";
  return serverMessage ?? 'Not sent: the server refused it.';
}
