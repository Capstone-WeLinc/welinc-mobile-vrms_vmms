import { useState } from 'react';
import { ActivityIndicator, Alert, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import type { PendingPhoto, PhotoSource, TicketPhoto } from '../hooks/useTicketPhotos';
import { colors } from '../theme';

// VRMS spec 0035, AC-12 to AC-13a: Before and After photos, Add photo, uploads, Not sent, viewer.
// Child 0001, AC-1: offline, photos already on the server are not drawn (their links expire).

type Props = {
  before: TicketPhoto[];
  after: TicketPhoto[];
  pending: PendingPhoto[];
  canAdd: boolean;
  offline: boolean;
  loadError: string | null;
  onAdd: (source: PhotoSource) => void;
  onRetry: (key: string) => void;
  onRemove: (key: string) => void;
};

function chooseSource(onAdd: (source: PhotoSource) => void): void {
  // AC-12: the camera first
  Alert.alert('Add photo', undefined, [
    { text: 'Take photo', onPress: () => onAdd('camera') },
    { text: 'Choose from gallery', onPress: () => onAdd('gallery') },
    { text: 'Cancel', style: 'cancel' },
  ]);
}

function Thumbs({
  photos,
  uploading,
  onOpen,
}: {
  photos: TicketPhoto[];
  uploading: PendingPhoto[];
  onOpen: (url: string) => void;
}) {
  if (photos.length === 0 && uploading.length === 0) return <Text style={styles.none}>None yet</Text>;
  return (
    <View style={styles.grid}>
      {photos.map((photo) => (
        <Pressable
          key={photo.id}
          accessibilityRole="imagebutton"
          accessibilityLabel="Open photo"
          onPress={() => onOpen(photo.url)}
        >
          <Image source={{ uri: photo.thumbnailUrl ?? photo.url }} style={styles.thumb} />
        </Pressable>
      ))}
      {uploading.map((photo) => (
        <View key={photo.key} style={styles.thumb}>
          <Image source={{ uri: photo.uri }} style={[styles.thumb, styles.dim]} />
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${Math.round(photo.progress * 100)}%` }]} />
          </View>
        </View>
      ))}
    </View>
  );
}

export function PhotoSection({
  before,
  after,
  pending,
  canAdd,
  offline,
  loadError,
  onAdd,
  onRetry,
  onRemove,
}: Props) {
  const [viewing, setViewing] = useState<string | null>(null);
  const uploading = pending.filter((p) => p.error === null);
  const failed = pending.filter((p) => p.error !== null);
  return (
    <>
      <View style={styles.header}>
        <Text style={styles.section}>Photos</Text>
        {canAdd ? (
          <Pressable accessibilityRole="button" onPress={() => chooseSource(onAdd)} style={styles.addButton}>
            <Text style={styles.addText}>Add photo</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={styles.block}>
        {loadError ? <Text style={styles.error}>{loadError}</Text> : null}
        <Text style={styles.group}>Before</Text>
        <Thumbs photos={offline ? [] : before} uploading={uploading.filter((p) => p.group === 'BEFORE')} onOpen={setViewing} />
        <Text style={styles.group}>After</Text>
        <Thumbs photos={offline ? [] : after} uploading={uploading.filter((p) => p.group === 'AFTER')} onOpen={setViewing} />
        {failed.map((photo) => (
          <View key={photo.key} style={styles.failedRow}>
            <Image source={{ uri: photo.uri }} style={styles.smallThumb} />
            <Text style={styles.failedText}>{photo.error}</Text>
            <Pressable accessibilityRole="button" onPress={() => onRetry(photo.key)} hitSlop={8}>
              <Text style={styles.link}>Retry</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => onRemove(photo.key)} hitSlop={8}>
              <Text style={styles.linkMuted}>Remove</Text>
            </Pressable>
          </View>
        ))}
        {offline && (before.length > 0 || after.length > 0) ? (
          <Text style={styles.none}>Offline: photos already sent show when you&apos;re back online.</Text>
        ) : null}
      </View>
      <Modal visible={viewing !== null} transparent animationType="fade" onRequestClose={() => setViewing(null)}>
        <Pressable accessibilityLabel="Close photo" style={styles.viewer} onPress={() => setViewing(null)}>
          {viewing ? (
            <>
              <ActivityIndicator style={StyleSheet.absoluteFill} color="#fff" />
              <Image source={{ uri: viewing }} style={styles.full} resizeMode="contain" />
            </>
          ) : null}
        </Pressable>
      </Modal>
    </>
  );
}

const THUMB = 76;

const styles = StyleSheet.create({
  header: { marginTop: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  section: { fontSize: 13, fontWeight: '700', color: colors.mutedStrong },
  addButton: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: colors.primary,
    justifyContent: 'center',
  },
  addText: { color: colors.primaryForeground, fontSize: 14, fontWeight: '600' },
  block: {
    backgroundColor: colors.card,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    gap: 6,
  },
  group: { fontSize: 12, fontWeight: '600', color: colors.mutedForeground },
  none: { fontSize: 13, color: colors.mutedForeground },
  error: { fontSize: 13, color: colors.destructive },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { width: THUMB, height: THUMB, borderRadius: 6, backgroundColor: colors.border },
  dim: { opacity: 0.5 },
  progressTrack: {
    position: 'absolute',
    left: 6,
    right: 6,
    bottom: 6,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.6)',
  },
  progressFill: { height: 4, borderRadius: 2, backgroundColor: colors.primary },
  failedRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  smallThumb: { width: 40, height: 40, borderRadius: 4, backgroundColor: colors.border },
  failedText: { flex: 1, fontSize: 13, color: colors.destructive },
  link: { fontSize: 14, fontWeight: '600', color: colors.primary },
  linkMuted: { fontSize: 14, color: colors.mutedForeground },
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', justifyContent: 'center' },
  full: { width: '100%', height: '100%' },
});
