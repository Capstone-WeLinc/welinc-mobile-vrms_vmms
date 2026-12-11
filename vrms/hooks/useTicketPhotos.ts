import { SaveFormat, ImageManipulator } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking } from 'react-native';

import type { CaptureProps, Shot } from '../camera/MultiShotCamera';
import { hasInAppCamera } from '../camera/support';
import { haptic, showToast } from '../ui/feedback';

import { vrmsApi, vrmsErrorMessage } from '../api/client';
import { PHOTO_QUALITY, photoGroupFor, photoResize, photoTakenAt, withWaitingPhotoChanges, type PhotoGroup } from '../logic/photos';
import { enqueue } from '../repositories/outbox';
import { keepPhotoFiles, localPhotoUri } from '../repositories/photoFiles';
import { readMeta, writeMeta } from '../repositories/ticketCache';
import { onUploadProgress, outboxChanged, syncNow } from '../sync/engine';
import type { OutboxRow, PhotoPayload } from '../sync/replayRules';

// VRMS spec 0035, AC-12 to AC-13a, and child 0001, AC-2 and AC-8: the ticket's photos and
// adding one. A new photo goes into the outbox with its resized file, its group and its time
// before anything is sent, so a dead spot or a killed app loses nothing.

export type TicketPhoto = {
  id: string;
  kind: string;
  url: string;
  thumbnailUrl: string | null;
  createdAt: string;
  /** Who took it (the viewer's caption). */
  uploadedBy?: { id: string; name: string };
  /** Child 0002, AC-15: your own photo may move between Before and After, or go. */
  canMove?: boolean;
  canRemove?: boolean;
};

type AttachmentList = {
  items: TicketPhoto[];
  can: { addFiles: boolean };
};

/** QA (offline photos): the last list read, kept per ticket so it shows offline. */
type KeptList = { items: TicketPhoto[]; canAdd: boolean; fetchedAt: string };

export type PendingPhoto = {
  key: string;
  /** The queued file: every try sends these same bytes, so a resend counts as a duplicate. */
  uri: string;
  group: PhotoGroup;
  /** 0 to 1 while it uploads; 0 while it waits. */
  progress: number;
  /** The reason it was Not applied, or null while it waits or sends. */
  error: string | null;
  row: OutboxRow;
};

/** The ticket's queued photos (waiting and Not applied), from the outbox rows `useTicket` reads. */
export function pendingPhotos(rows: OutboxRow[], progress: Record<string, number>): PendingPhoto[] {
  return rows
    .filter((row) => row.kind === 'ticket.photo' && row.file_path)
    .map((row) => ({
      key: row.id,
      uri: row.file_path as string,
      group: (JSON.parse(row.payload) as PhotoPayload).group,
      progress: progress[row.file_path as string] ?? 0,
      error: row.state === 'not_applied' ? row.last_error : null,
      row,
    }));
}

export type PhotoSource = 'camera' | 'gallery';

const BEFORE_KINDS = ['VEHICLE_PHOTO'];
const AFTER_KINDS = ['PROOF'];

function explainPermission(source: PhotoSource): void {
  const what = source === 'camera' ? 'the camera' : 'your photos';
  // Child 0002, AC-5: a toast, never a system alert
  showToast(`Allow ${what}`, {
    kind: 'info',
    description: `Photos of the truck are proof of the repair. Allow ${what} for this app in your phone's settings.`,
    action: { label: 'Open settings', onPress: () => void Linking.openSettings() },
  });
}

async function allowed(source: PhotoSource): Promise<boolean> {
  const answer =
    source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
  return answer.granted;
}

/** AC-12: the long side down to 2048 px, JPEG 0.8. Small photos are still re-encoded once. */
async function prepare(asset: Shot): Promise<string> {
  const context = ImageManipulator.manipulate(asset.uri);
  const size = photoResize(asset.width, asset.height);
  if (size) context.resize(size);
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ compress: PHOTO_QUALITY, format: SaveFormat.JPEG });
  return saved.uri;
}

export function useTicketPhotos(
  userId: string,
  ticketId: string,
  workStartedAt: string | null,
  enabled: boolean,
  online: boolean,
  /** The ticket's waiting outbox rows (useTicket): a queued move or remove shows at once (R14). */
  waiting: OutboxRow[] = [],
) {
  const [photos, setPhotos] = useState<TicketPhoto[]>([]);
  const [canAdd, setCanAdd] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [loaded, setLoaded] = useState(false);

  // Bumped when saved photo files arrive, so the tiles switch to them
  const [filesSaved, setFilesSaved] = useState(0);
  // The server's list was read in this screen: the kept copy never draws over it
  const fresh = useRef(false);

  const reload = useCallback(async () => {
    if (!enabled || !online) return;
    try {
      const { data } = await vrmsApi.get<AttachmentList>(`/vrms/repairs/${ticketId}/attachments`);
      const items = data.items.filter((item) => [...BEFORE_KINDS, ...AFTER_KINDS].includes(item.kind));
      fresh.current = true;
      setPhotos(items);
      setCanAdd(data.can.addFiles);
      setLoadError(null);
      setLoaded(true);
      // QA (offline photos): kept on the phone with a saved copy of each, for the next time offline
      const kept: KeptList = { items, canAdd: data.can.addFiles, fetchedAt: new Date().toISOString() };
      void writeMeta(`vrms_photos_${ticketId}`, kept).catch(() => undefined);
      void keepPhotoFiles(items)
        .then(() => setFilesSaved((count) => count + 1))
        .catch(() => undefined);
    } catch (error) {
      setLoadError(vrmsErrorMessage(error, "Photos couldn't load."));
    }
  }, [ticketId, enabled, online]);

  // QA (offline photos): the kept list shows first, so a ticket opened offline still has its photos
  useEffect(() => {
    let current = true;
    void readMeta<KeptList>(`vrms_photos_${ticketId}`)
      .then((kept) => {
        if (!current || !kept || fresh.current) return;
        setPhotos(kept.items);
        setCanAdd(kept.canAdd);
        setLoaded(true);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [ticketId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  // Upload progress on the thumbnail (AC-13); a finished upload refreshes the server's list
  useEffect(
    () =>
      onUploadProgress((file, value) => {
        setProgress((current) => ({ ...current, [file]: value }));
        if (value >= 1) void reload();
      }),
    [reload],
  );

  // The group and time are fixed when the photo is taken, before the row is written (spec 0035,
  // child 0001 AC-8); the photo is resized and queued, then sent when online
  const save = useCallback(
    async (asset: Shot, takenAt: string) => {
      const payload: PhotoPayload = { group: photoGroupFor(workStartedAt), takenAt };
      const file = await prepare(asset);
      await enqueue({ owner: userId, kind: 'ticket.photo', ticketId, payload, sourceFile: file });
      outboxChanged();
      if (online) await syncNow(userId).catch(() => undefined);
    },
    [online, ticketId, userId, workStartedAt],
  );

  // F-3: Take photo opens the in app camera for several shots when the APK has it (build 6)
  const [capturing, setCapturing] = useState(false);

  // The failure toast's Retry runs the newest add
  const retry = useRef<((source: PhotoSource) => Promise<void>) | null>(null);
  const add = useCallback(
    async (source: PhotoSource) => {
      try {
        if (!(await allowed(source))) {
          explainPermission(source);
          return;
        }
        if (source === 'camera' && hasInAppCamera()) {
          setCapturing(true);
          return;
        }
        const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], exif: true, quality: 1 };
        const result =
          source === 'camera'
            ? await ImagePicker.launchCameraAsync(options)
            : await ImagePicker.launchImageLibraryAsync(options);
        const returnedAt = new Date();
        const asset = result.canceled ? undefined : result.assets[0];
        if (!asset) return;
        await save(asset, photoTakenAt(source === 'gallery' ? asset.exif : null, returnedAt));
      } catch (error) {
        if (__DEV__) console.warn('[repairs] photo add failed', error);
        haptic.warning();
        // A plain reason, never the raw error: saving the picture on this phone failed
        showToast("Couldn't add the photo", {
          kind: 'err',
          description: 'It wasn’t saved on this phone. Try it again.',
          action: { label: 'Retry', onPress: () => void retry.current?.(source) },
        });
      }
    },
    [save],
  );
  useEffect(() => {
    retry.current = add;
  }, [add]);

  const capture: CaptureProps = {
    visible: capturing,
    groupLabel: photoGroupFor(workStartedAt) === 'BEFORE' ? 'Before' : 'After',
    onClose: () => setCapturing(false),
    onShot: async (shot) => {
      try {
        await save(shot, photoTakenAt(null, new Date()));
      } catch (error) {
        if (__DEV__) console.warn('[repairs] camera photo save failed', error);
        haptic.warning();
        showToast("Couldn't keep a photo", { kind: 'err', description: 'It wasn’t saved on this phone. Take it again.' });
      }
    },
  };

  // A queued move or remove that left the queue was sent (or refused): it stays applied until the
  // server's list is read again, so the photo never flickers back to where it was
  const changes = useMemo(() => waiting.filter((row) => row.kind === 'photo.move' || row.kind === 'photo.remove'), [waiting]);
  const lastChanges = useRef<OutboxRow[]>([]);
  const [leaving, setLeaving] = useState<OutboxRow[]>([]);
  useEffect(() => {
    const left = lastChanges.current.filter((row) => !changes.some((now) => now.id === row.id));
    lastChanges.current = changes;
    if (left.length === 0) return;
    setLeaving((current) => [...current, ...left]);
    void reload().finally(() => setLeaving((current) => current.filter((row) => !left.includes(row))));
  }, [changes, reload]);

  const shown = useMemo(() => {
    void filesSaved;
    // The saved copy draws the tile; offline it stands in for the full photo too (its link can't load)
    const local = photos.map((photo) => {
      const file = localPhotoUri(photo.id);
      return file ? { ...photo, thumbnailUrl: file, url: online ? photo.url : file } : photo;
    });
    return withWaitingPhotoChanges(local, [...leaving, ...waiting]);
  }, [filesSaved, leaving, online, photos, waiting]);

  return {
    /** Props for <MultiShotCamera> on the screen that uses this hook (F-3). */
    capture,
    before: shown.filter((p) => BEFORE_KINDS.includes(p.kind)),
    after: shown.filter((p) => AFTER_KINDS.includes(p.kind)),
    progress,
    /** Offline before the first load the add right is unknown: the ticket's own rules decide. */
    canAdd: loaded ? canAdd : true,
    loadError,
    reload,
    add,
  };
}
