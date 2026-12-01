import { isAxiosError } from 'axios';
import { SaveFormat, ImageManipulator } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Linking } from 'react-native';

import { vrmsApi, vrmsErrorMessage } from '../api/client';
import {
  PHOTO_QUALITY,
  photoGroupFor,
  photoResize,
  photoTakenAt,
  uploadFailureText,
  type PhotoGroup,
} from '../logic/photos';

// VRMS spec 0035, AC-12 to AC-13a: the ticket's photos, adding one, and the Not sent row.
// Not sent photos live in memory in this slice; child 0001 keeps them across restarts.

export type TicketPhoto = {
  id: string;
  kind: string;
  url: string;
  thumbnailUrl: string | null;
  createdAt: string;
};

type AttachmentList = {
  items: TicketPhoto[];
  can: { addFiles: boolean };
};

export type PendingPhoto = {
  key: string;
  /** The resized file: every retry sends these same bytes, so a resend counts as a duplicate. */
  uri: string;
  group: PhotoGroup;
  takenAt: string;
  /** 0 to 1 while it uploads; null once it failed. */
  progress: number | null;
  error: string | null;
};

export type PhotoSource = 'camera' | 'gallery';

const BEFORE_KINDS = ['VEHICLE_PHOTO'];
const AFTER_KINDS = ['PROOF'];

function explainPermission(source: PhotoSource): void {
  const what = source === 'camera' ? 'the camera' : 'your photos';
  Alert.alert(
    `Allow ${what}`,
    `Photos of the truck are proof of the repair. Allow ${what} for this app in your phone's settings.`,
    [
      { text: 'Not now', style: 'cancel' },
      { text: 'Open settings', onPress: () => void Linking.openSettings() },
    ],
  );
}

async function allowed(source: PhotoSource): Promise<boolean> {
  const answer =
    source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
  return answer.granted;
}

/** AC-12: the long side down to 2048 px, JPEG 0.8. Small photos are still re-encoded once. */
async function prepare(asset: ImagePicker.ImagePickerAsset): Promise<string> {
  const context = ImageManipulator.manipulate(asset.uri);
  const size = photoResize(asset.width, asset.height);
  if (size) context.resize(size);
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ compress: PHOTO_QUALITY, format: SaveFormat.JPEG });
  return saved.uri;
}

export function useTicketPhotos(ticketId: string, workStartedAt: string | null, enabled: boolean) {
  const [photos, setPhotos] = useState<TicketPhoto[]>([]);
  const [canAdd, setCanAdd] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingPhoto[]>([]);
  const counter = useRef(0);

  const reload = useCallback(async () => {
    if (!enabled) return;
    try {
      const { data } = await vrmsApi.get<AttachmentList>(`/vrms/repairs/${ticketId}/attachments`);
      setPhotos(data.items.filter((item) => [...BEFORE_KINDS, ...AFTER_KINDS].includes(item.kind)));
      setCanAdd(data.can.addFiles);
      setLoadError(null);
    } catch (error) {
      setLoadError(vrmsErrorMessage(error, "Photos couldn't load."));
    }
  }, [ticketId, enabled]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  const patch = (key: string, change: Partial<PendingPhoto>) =>
    setPending((list) => list.map((p) => (p.key === key ? { ...p, ...change } : p)));

  const send = useCallback(
    async (photo: PendingPhoto) => {
      patch(photo.key, { progress: 0, error: null });
      const form = new FormData();
      // React Native's FormData takes a file as { uri, name, type }
      form.append('file', { uri: photo.uri, name: `photo-${photo.key}.jpg`, type: 'image/jpeg' } as unknown as Blob);
      form.append('kind', 'PHOTO');
      form.append('group', photo.group);
      form.append('takenAt', photo.takenAt);
      try {
        // A duplicate answer (the same bytes already there) counts as sent (AC-13)
        await vrmsApi.post(`/vrms/repairs/${ticketId}/attachments`, form, {
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: (event) => {
            if (event.total) patch(photo.key, { progress: Math.min(event.loaded / event.total, 1) });
          },
        });
        setPending((list) => list.filter((p) => p.key !== photo.key));
        await reload();
      } catch (error) {
        const status = isAxiosError(error) ? error.response?.status : undefined;
        const message = status === undefined ? null : vrmsErrorMessage(error, '');
        patch(photo.key, { progress: null, error: uploadFailureText(status, message || null) });
      }
    },
    [ticketId, reload],
  );

  const add = useCallback(
    async (source: PhotoSource) => {
      try {
        if (!(await allowed(source))) {
          explainPermission(source);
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
        // The group and time are fixed now, before any upload or retry (spec 0035)
        const group = photoGroupFor(workStartedAt);
        const takenAt = photoTakenAt(source === 'gallery' ? asset.exif : null, returnedAt);
        const uri = await prepare(asset);
        counter.current += 1;
        const photo: PendingPhoto = {
          key: `${Date.now()}-${counter.current}`,
          uri,
          group,
          takenAt,
          progress: 0,
          error: null,
        };
        setPending((list) => [...list, photo]);
        await send(photo);
      } catch (error) {
        Alert.alert("Couldn't add the photo", error instanceof Error ? error.message : 'Try again.');
      }
    },
    [workStartedAt, send],
  );

  const retry = (key: string) => {
    const photo = pending.find((p) => p.key === key);
    if (photo) void send(photo);
  };
  const remove = (key: string) => setPending((list) => list.filter((p) => p.key !== key));

  return {
    before: photos.filter((p) => BEFORE_KINDS.includes(p.kind)),
    after: photos.filter((p) => AFTER_KINDS.includes(p.kind)),
    pending,
    canAdd,
    loadError,
    reload,
    add,
    retry,
    remove,
  };
}
