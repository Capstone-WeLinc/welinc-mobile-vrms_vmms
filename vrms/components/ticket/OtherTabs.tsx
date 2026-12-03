import { Camera, ImagePlus, Trash2, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { FlatList, Image, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { queuePhotoMove, queuePhotoRemove } from '../../actions';
import { fetchTimeline, fetchTruckHistory, type TimelineEvent, type TruckHistoryTicket } from '../../api/ticketReads';
import { pendingPhotos, type PendingPhoto, type TicketPhoto, type useTicketPhotos } from '../../hooks/useTicketPhotos';
import { priorityLabel } from '../../logic/moves';
import { photoGroupFor } from '../../logic/photos';
import { keepPage, pageLabel, viewerPages, type ViewerPage } from '../../logic/photoViewer';
import { showsTruckHistory, truckHistoryFacts } from '../../logic/ticketRules';
import { eventTitle, phoneTimeline } from '../../logic/timeline';
import type { OutboxRow } from '../../sync/replayRules';
import type { TicketDetail, TicketView } from '../../types';
import { haptic, showToast } from '../../ui/feedback';
import { Button, Card, Divider, ErrorLine, IconButton, SkeletonRows } from '../../ui/primitives';
import { Sheet, type SheetHandle } from '../../ui/Sheet';
import { TOUCH, type, ui } from '../../ui/tokens';

// VRMS spec 0035 child 0002, T2e Photos, Info and History (AC-15, AC-16).

type Photos = ReturnType<typeof useTicketPhotos>;
type Page = ViewerPage<TicketPhoto, PendingPhoto>;

export function PhotosTab({
  userId,
  ticket,
  photos,
  queueRows,
  offline,
  addSheet,
}: {
  userId: string;
  ticket: TicketView | TicketDetail;
  photos: Photos;
  queueRows: OutboxRow[];
  offline: boolean;
  addSheet: React.RefObject<SheetHandle | null>;
}) {
  const [shown, setShown] = useState<string | null>(null);
  const pending = pendingPhotos(queueRows, photos.progress);
  const pages = viewerPages(photos.before, photos.after, pending);
  const group = photoGroupFor((ticket as TicketDetail).workStartedAt ?? null);
  const sections: { key: 'BEFORE' | 'AFTER'; title: string; empty: string; stored: TicketPhoto[] }[] = [
    { key: 'BEFORE', title: 'Before', empty: 'Take one before you start work.', stored: photos.before },
    { key: 'AFTER', title: 'After', empty: group === 'AFTER' ? 'Take at least one once the work is done.' : 'After photos open once you start work.', stored: photos.after },
  ];
  return (
    <View style={styles.stack}>
      {photos.loadError && !offline ? <ErrorLine message={photos.loadError} onRetry={() => void photos.reload()} /> : null}
      {offline ? <Text style={type.cap}>Offline. Photos you add send when you&apos;re back.</Text> : null}
      {sections.map((section) => {
        const queued = pending.filter((photo) => photo.group === section.key);
        return (
          <Card key={section.key} style={styles.photoCard}>
            <Text style={type.h2}>
              {section.title} <Text style={type.cap}>{section.stored.length + queued.length}</Text>
            </Text>
            {section.stored.length + queued.length === 0 ? <Text style={type.cap}>{section.empty}</Text> : null}
            <View style={styles.grid}>
              {section.stored.map((photo) => (
                <Pressable key={photo.id} onPress={() => setShown(photo.id)} accessibilityRole="imagebutton" accessibilityLabel={`${section.title} photo`}>
                  <Image source={{ uri: photo.thumbnailUrl ?? photo.url }} style={styles.thumb} />
                </Pressable>
              ))}
              {queued.map((photo) => (
                <Pressable key={photo.key} onPress={() => setShown(photo.key)} accessibilityRole="imagebutton" accessibilityLabel="Photo waiting to send">
                  <Image source={{ uri: photo.uri }} style={[styles.thumb, { opacity: photo.error ? 0.4 : 0.75 }]} />
                  <Text style={styles.thumbNote}>{photo.error ? 'Not applied' : photo.progress > 0 ? `${Math.round(photo.progress * 100)}%` : 'Waiting'}</Text>
                </Pressable>
              ))}
            </View>
          </Card>
        );
      })}
      {photos.canAdd ? <Button label="Add a photo" icon={ImagePlus} tone="soft" onPress={() => addSheet.current?.open()} /> : null}
      {shown ? <PhotoViewer userId={userId} ticketId={ticket.id} pages={pages} startKey={shown} onClose={() => setShown(null)} /> : null}
    </View>
  );
}

/** AC-15: the app's own Add a photo sheet, saying where the photo goes. */
export function AddPhotoSheet({ sheetRef, group, onPick }: { sheetRef: React.Ref<SheetHandle>; group: 'BEFORE' | 'AFTER'; onPick: (source: 'camera' | 'gallery') => void }) {
  return (
    <Sheet ref={sheetRef} title="Add a photo">
      <Text style={type.cap}>It goes in {group === 'BEFORE' ? 'Before' : 'After'}.</Text>
      <Button label="Take a photo" icon={Camera} onPress={() => onPick('camera')} />
      <Button label="Choose from gallery" icon={ImagePlus} tone="soft" onPress={() => onPick('gallery')} />
    </Sheet>
  );
}

function PhotoViewer({ userId, ticketId, pages, startKey, onClose }: { userId: string; ticketId: string; pages: Page[]; startKey: string | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const confirm = useRef<SheetHandle>(null);
  const list = useRef<FlatList<Page>>(null);
  const strip = useRef<ScrollView>(null);
  const [state, setState] = useState<{ key: string | null; index: number }>({ key: startKey, index: 0 });
  const index = keepPage(pages, state.key ?? startKey, state.index);
  const current = index >= 0 ? pages[index] : undefined;

  // The list changed under the viewer (a move or a remove): keep the same photo, or close
  useEffect(() => {
    if (startKey && pages.length === 0) onClose();
  }, [onClose, pages.length, startKey]);

  if (!startKey || !current) return null;
  const target = current.kind === 'stored' ? { attachmentId: current.photo.id } : { queuedRowId: current.photo.row.id };
  const canMove = current.kind === 'queued' || Boolean(current.photo.canMove);
  const canRemove = current.kind === 'queued' || Boolean(current.photo.canRemove);
  const other = current.group === 'BEFORE' ? 'AFTER' : 'BEFORE';
  const uriOf = (page: Page) => (page.kind === 'stored' ? page.photo.url : page.photo.uri);
  const thumbOf = (page: Page) => (page.kind === 'stored' ? (page.photo.thumbnailUrl ?? page.photo.url) : page.photo.uri);

  const goTo = (next: number) => {
    list.current?.scrollToIndex({ index: next, animated: true });
    setState({ key: pages[next]?.key ?? null, index: next });
  };
  const onSettled = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(event.nativeEvent.contentOffset.x / width);
    if (next !== index && pages[next]) {
      haptic.tick();
      setState({ key: pages[next].key, index: next });
      strip.current?.scrollTo({ x: Math.max(0, next * 64 - width / 2 + 32), animated: true });
    }
  };

  const move = async () => {
    const ok = await queuePhotoMove(userId, ticketId, target, other);
    if (!ok) return showToast('This photo is sending. Try again in a moment.');
    haptic.tick();
    showToast(`Moved to ${other === 'BEFORE' ? 'Before' : 'After'}`);
  };
  const remove = async () => {
    confirm.current?.close();
    const ok = await queuePhotoRemove(userId, ticketId, target);
    if (!ok) return showToast('This photo is sending. Try again in a moment.');
    showToast('Photo removed');
    setState({ key: null, index });
  };

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.viewer, { paddingTop: insets.top, paddingBottom: insets.bottom + 12 }]}>
        <View style={styles.viewerBar}>
          <Text style={styles.viewerTitle}>
            {current.group === 'BEFORE' ? 'Before' : 'After'}
            {current.kind === 'queued' ? ' · waiting to send' : ''}
          </Text>
          <Text style={styles.viewerCount}>{pageLabel(index, pages.length)}</Text>
          <IconButton icon={X} label="Close the photo" tone="plain" onPress={onClose} />
        </View>
        <FlatList
          ref={list}
          data={pages}
          keyExtractor={(page) => page.key}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={index}
          getItemLayout={(_, at) => ({ length: width, offset: width * at, index: at })}
          onMomentumScrollEnd={onSettled}
          renderItem={({ item }) => <Image source={{ uri: uriOf(item) }} style={{ width, flex: 1 }} resizeMode="contain" accessibilityLabel={`${item.group === 'BEFORE' ? 'Before' : 'After'} photo`} />}
          style={{ flex: 1 }}
        />
        <ScrollView ref={strip} horizontal contentContainerStyle={styles.strip} showsHorizontalScrollIndicator={false}>
          {pages.map((page, at) => (
            <Pressable key={page.key} onPress={() => goTo(at)} accessibilityRole="imagebutton" accessibilityLabel={`Photo ${pageLabel(at, pages.length)}`}>
              <Image source={{ uri: thumbOf(page) }} style={[styles.stripThumb, at === index && styles.stripOn]} />
            </Pressable>
          ))}
        </ScrollView>
        <View style={styles.viewerActions}>
          {canMove ? <Button label={`Move to ${other === 'BEFORE' ? 'Before' : 'After'}`} tone="soft" style={{ flex: 1 }} onPress={() => void move()} /> : null}
          {canRemove ? <Button label="Remove" icon={Trash2} tone="line" style={{ flex: 1 }} onPress={() => confirm.current?.open()} /> : null}
        </View>
        <Sheet ref={confirm} title="Remove this photo?">
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button label="Keep it" tone="soft" style={{ flex: 1 }} onPress={() => confirm.current?.close()} />
            <Button label="Remove" tone="danger" style={{ flex: 1 }} onPress={() => void remove()} />
          </View>
        </Sheet>
      </View>
    </Modal>
  );
}

export function InfoTab({ ticket }: { ticket: TicketView | TicketDetail }) {
  const rows: [string, string | null][] = [
    ['Truck', ticket.vehicleModel],
    ['Garage', ticket.garageLocation],
    ['Priority', priorityLabel(ticket.priority)],
    ['Due', ticket.dueAt ? `${new Date(ticket.dueAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}${ticket.dueAtSource === 'MANUAL' ? ' · set by hand' : ticket.dueAtSource ? ' · set by priority' : ''}` : null],
    ['Mechanics', ticket.mechanics.map((mechanic) => mechanic.name).join(', ') || null],
    ['Repair no.', ticket.repairNumber],
    ['Driver', ticket.driverName],
    ['Odometer in', ticket.odometerReading != null ? `${ticket.odometerReading.toLocaleString('en-US')} km` : null],
  ];
  return (
    <View style={styles.stack}>
      <Card>
        {rows
          .filter(([, value]) => value)
          .map(([label, value], index) => (
            <View key={label}>
              {index > 0 ? <Divider inset={16} /> : null}
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>{label}</Text>
                <Text style={[styles.infoValue, label === 'Repair no.' && { fontFamily: 'monospace' }]}>{value}</Text>
              </View>
            </View>
          ))}
      </Card>
    </View>
  );
}

export function HistoryTab({ ticket, userId, offline, initial }: { ticket: TicketView | TicketDetail; userId: string; offline: boolean; initial?: 'truck' | 'repair' }) {
  const truckAllowed = showsTruckHistory(ticket, userId) && Boolean(ticket.vehicleId);
  const [view, setView] = useState<'truck' | 'repair'>(truckAllowed && initial !== 'repair' ? 'truck' : 'repair');
  const [truck, setTruck] = useState<TruckHistoryTicket[] | null>(null);
  const [events, setEvents] = useState<TimelineEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (offline) return;
    let active = true;
    const load = view === 'truck' && ticket.vehicleId ? fetchTruckHistory(ticket.vehicleId).then((rows) => active && setTruck(rows.filter((row) => row.id !== ticket.id))) : fetchTimeline(ticket.id).then((rows) => active && setEvents(phoneTimeline(rows)));
    load.catch(() => active && setError("History couldn't load."));
    return () => {
      active = false;
    };
  }, [offline, ticket.id, ticket.vehicleId, view]);

  const facts = truck ? truckHistoryFacts(ticket, truck) : null;
  return (
    <View style={styles.stack}>
      {truckAllowed ? (
        <View style={styles.segment} accessibilityRole="tablist">
          {(['truck', 'repair'] as const).map((key) => (
            <Pressable key={key} onPress={() => setView(key)} style={[styles.segmentButton, view === key && styles.segmentOn]} accessibilityRole="tab" accessibilityState={{ selected: view === key }}>
              <Text style={[styles.segmentText, view === key && { color: ui.ink }]}>{key === 'truck' ? 'This truck' : 'This repair'}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {offline ? <Text style={type.cap}>History needs a connection.</Text> : null}
      {error ? <ErrorLine message={error} onRetry={() => setError(null)} /> : null}
      {!offline && !error && ((view === 'truck' && !truck) || (view === 'repair' && !events)) ? <SkeletonRows count={3} /> : null}
      {view === 'truck' && truck && facts ? (
        <Card style={{ padding: 16, gap: 14 }}>
          {facts.lines.map((line) => (
            <Text key={line} style={[type.body, { fontWeight: '600' }]}>
              {line}
            </Text>
          ))}
          {truck.length === 0 ? <Text style={type.cap}>No earlier repairs on this truck.</Text> : null}
          {truck.map((row) => (
            <View key={row.id} style={styles.rail}>
              <View style={styles.railDot} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={type.cap}>
                  {new Date(row.closedAt ?? row.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} · {row.garageName}
                </Text>
                {row.issues.map((issue, index) => (
                  <Text key={index} style={type.body}>
                    {issue.description}
                    {issue.categoryName && facts.sameArea({ issues: [issue] }) ? <Text style={styles.same}>  Same area</Text> : null}
                  </Text>
                ))}
                {row.issues.filter((issue) => issue.resolutionNote).map((issue, index) => (
                  <Text key={`r${index}`} style={type.cap}>
                    Fixed: {issue.resolutionNote}
                  </Text>
                ))}
              </View>
            </View>
          ))}
        </Card>
      ) : null}
      {view === 'repair' && events ? (
        <Card style={{ padding: 16, gap: 12 }}>
          {events.map((event) => (
            <View key={event.id} style={styles.rail}>
              <View style={styles.railDot} />
              <View style={{ flex: 1 }}>
                <Text style={[type.body, { fontWeight: '600' }]}>{eventTitle(event)}</Text>
                <Text style={type.cap}>
                  {event.actor?.name ?? 'System'} · {new Date(event.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                </Text>
                {event.note ? <Text style={styles.note}>“{event.note}”</Text> : null}
              </View>
            </View>
          ))}
        </Card>
      ) : null}
    </View>
  );
}


const styles = StyleSheet.create({
  stack: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 24, gap: 12 },
  photoCard: { padding: 16, gap: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { width: 96, height: 96, borderRadius: 12, backgroundColor: ui.chip },
  thumbNote: { position: 'absolute', bottom: 6, left: 6, fontSize: 11, fontWeight: '700', color: '#ffffff', backgroundColor: 'rgba(15,20,69,0.7)', paddingHorizontal: 6, borderRadius: 6, overflow: 'hidden' },
  viewer: { flex: 1, backgroundColor: '#05071c' },
  viewerBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, minHeight: 56 },
  viewerTitle: { flex: 1, color: '#ffffff', fontSize: 17, fontWeight: '700' },
  viewerCount: { color: 'rgba(255,255,255,0.7)', fontSize: 14, fontFamily: 'monospace', marginRight: 4 },
  strip: { gap: 8, padding: 12 },
  stripThumb: { width: 56, height: 56, borderRadius: 8, opacity: 0.6 },
  stripOn: { opacity: 1, borderWidth: 2, borderColor: ui.gold },
  viewerActions: { flexDirection: 'row', gap: 10, paddingHorizontal: 16 },
  infoRow: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: TOUCH, alignItems: 'flex-start' },
  infoLabel: { width: 104, fontSize: 14, color: ui.muted },
  infoValue: { flex: 1, fontSize: 15, color: ui.ink },
  segment: { flexDirection: 'row', backgroundColor: ui.chip, borderRadius: 999, padding: 4, minHeight: TOUCH },
  segmentButton: { flex: 1, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: ui.card },
  segmentText: { fontSize: 14, fontWeight: '600', color: ui.mutedStrong },
  rail: { flexDirection: 'row', gap: 12 },
  railDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: ui.navy, marginTop: 6 },
  same: { fontSize: 12, fontWeight: '700', color: ui.soonFg },
  note: { fontSize: 14, color: ui.body, marginTop: 2 },
});
