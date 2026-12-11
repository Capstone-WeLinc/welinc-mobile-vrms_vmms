import { CameraView, type CameraCapturedPicture } from 'expo-camera';
import { Check, X, Zap, ZapOff } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { haptic, showToast } from '../ui/feedback';
import { ICON, TOUCH } from '../ui/tokens';
import type { CaptureProps } from './MultiShotCamera';

// F-3: a mechanic takes every photo of a job in one go, the way a phone camera works: each tap
// of the shutter saves a photo to the outbox at once (so a killed app keeps it), the newest shows
// beside the shutter with the count, and Done goes back to the ticket. This file imports
// expo-camera, so only MultiShotCamera loads it, after the native module check.

export type Shot = { uri: string; width: number; height: number };

export default function CameraScreen({ groupLabel, onShot, onClose }: CaptureProps) {
  const insets = useSafeAreaInsets();
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(false);
  const [taken, setTaken] = useState<string[]>([]);

  const shoot = async () => {
    if (!camera.current || !ready || busy) return;
    setBusy(true);
    try {
      const picture: CameraCapturedPicture = await camera.current.takePictureAsync({ quality: 1, shutterSound: true });
      haptic.success();
      setTaken((now) => [...now, picture.uri]);
      // Saved in the background: the next shot never waits for the resize and the outbox write
      void onShot({ uri: picture.uri, width: picture.width, height: picture.height });
    } catch {
      haptic.warning();
      showToast("Couldn't take the photo", { kind: 'err', description: 'Hold the phone still and try again.' });
    } finally {
      setBusy(false);
    }
  };

  const last = taken.at(-1) ?? null;

  return (
    <View style={styles.page}>
      <CameraView
        ref={camera}
        style={StyleSheet.absoluteFill}
        facing="back"
        flash={flash ? 'on' : 'off'}
        animateShutter
        onCameraReady={() => setReady(true)}
        onMountError={() => {
          showToast("The camera didn't open", { kind: 'err', description: 'Close other apps using the camera and try again.' });
          onClose();
        }}
      />

      <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={onClose} style={styles.round} accessibilityRole="button" accessibilityLabel="Close the camera">
          <X size={ICON.lg} color="#ffffff" strokeWidth={ICON.stroke} />
        </Pressable>
        <View style={styles.tag}>
          <Text style={styles.tagText} maxFontSizeMultiplier={1.3}>{groupLabel} photos</Text>
        </View>
        <Pressable onPress={() => setFlash(!flash)} style={styles.round} accessibilityRole="switch" accessibilityState={{ checked: flash }} accessibilityLabel="Flash">
          {flash ? <Zap size={ICON.lg} color="#ffd166" strokeWidth={ICON.stroke} /> : <ZapOff size={ICON.lg} color="#ffffff" strokeWidth={ICON.stroke} />}
        </Pressable>
      </View>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + 20 }]}>
        <View style={styles.side}>
          {last ? (
            <View>
              <Image source={{ uri: last }} style={styles.thumb} accessibilityLabel={`${taken.length} taken`} />
              <Text style={styles.count} maxFontSizeMultiplier={1.1}>{taken.length}</Text>
            </View>
          ) : null}
        </View>
        <Pressable onPress={() => void shoot()} disabled={!ready || busy} style={({ pressed }) => [styles.shutter, (pressed || busy) && { transform: [{ scale: 0.94 }] }]} accessibilityRole="button" accessibilityLabel="Take a photo">
          <View style={[styles.shutterInner, !ready && { opacity: 0.5 }]} />
        </Pressable>
        <View style={[styles.side, { alignItems: 'flex-end' }]}>
          {taken.length > 0 ? (
            <Pressable onPress={onClose} style={styles.done} accessibilityRole="button" accessibilityLabel={`Done, ${taken.length} ${taken.length === 1 ? 'photo' : 'photos'}`}>
              <Check size={ICON.md} color="#0f1445" strokeWidth={ICON.stroke} />
              <Text style={styles.doneText}>Done</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#000000' },
  top: { position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  round: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  tag: { paddingHorizontal: 12, paddingVertical: 6, marginHorizontal: 8, flexShrink: 1, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.45)' },
  tagText: { color: '#ffffff', fontSize: 14, fontWeight: '600' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 24, paddingTop: 20, backgroundColor: 'rgba(0,0,0,0.35)' },
  side: { flex: 1 },
  thumb: { width: 52, height: 52, borderRadius: 12, borderWidth: 2, borderColor: '#ffffff' },
  count: { position: 'absolute', right: -6, top: -6, minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, overflow: 'hidden', backgroundColor: '#ffffff', color: '#0f1445', fontSize: 12, fontWeight: '700', textAlign: 'center', lineHeight: 22 },
  shutter: { width: 76, height: 76, borderRadius: 38, borderWidth: 4, borderColor: '#ffffff', alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 60, height: 60, borderRadius: 30, backgroundColor: '#ffffff' },
  done: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: TOUCH, paddingHorizontal: 16, borderRadius: 999, backgroundColor: '#ffffff' },
  doneText: { color: '#0f1445', fontSize: 15, fontWeight: '700' },
});
