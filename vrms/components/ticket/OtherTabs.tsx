import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';

import { ArrowLeftRight, ArrowRight, Camera, Circle, History, ImagePlus, ListChecks, MoreHorizontal, Trash2, X, type LucideIcon } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Animated as RNAnimated, FlatList, Image, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { issueText } from '../../logic/issueText';
import { ConfirmSheet } from '../../../components/ConfirmSheet';
import { queuePhotoMove, queuePhotoRemove } from '../../actions';
import { fetchTimeline, fetchTruckHistory, type TimelineEvent, type TruckHistoryTicket } from '../../api/ticketReads';
import { pendingPhotos, type PendingPhoto, type TicketPhoto, type useTicketPhotos } from '../../hooks/useTicketPhotos';
import { lateText } from '../../logic/myTickets';
import { priorityLabel } from '../../logic/moves';
import { photoGroupFor } from '../../logic/photos';
import { keepPage, pageLabel, viewerPages, type ViewerPage } from '../../logic/photoViewer';
import { showsTruckHistory, truckHistoryFacts } from '../../logic/ticketRules';
import { eventTitle, phoneTimeline } from '../../logic/timeline';
import type { OutboxRow } from '../../sync/replayRules';
import type { TicketDetail, TicketView } from '../../types';
import { haptic, showToast } from '../../ui/feedback';
import { Button, Card, Divider, EmptyState, ErrorLine, SkeletonRows } from '../../ui/primitives';
import { PhotoTile } from './pieces';
import { mechanicWithOrigin } from '../../logic/garagePick';
import { Sheet, type SheetHandle } from '../../ui/Sheet';
import { TOUCH, type, ui } from '../../ui/tokens';
import { ZoomableImage } from '../../ui/ZoomableImage';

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
  const { width } = useWindowDimensions();
  const size = Math.floor((width - 32 - 12) / 3);
  const needsAfter = ticket.status === 'IN_PROGRESS';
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
      {photos.canAdd ? <Button label="Add a photo" icon={ImagePlus} tone="soft" onPress={() => addSheet.current?.open()} /> : null}
      {sections.map((section) => {
        const queued = pending.filter((photo) => photo.group === section.key);
        const count = section.stored.length + queued.length;
        return (
          <View key={section.key} style={styles.photoGroup}>
            <View style={styles.photoHead}>
              <Text style={type.h2}>{section.title}</Text>
              <Text style={type.cap}>{count}</Text>
              {section.key === 'AFTER' && needsAfter && count === 0 ? <Text style={styles.needed}>Needed to send</Text> : null}
            </View>
            {count === 0 ? <Text style={type.cap}>{section.empty}</Text> : null}
            <View style={styles.grid}>
              {section.stored.map((photo) => (
                <PhotoTile key={photo.id} uri={photo.thumbnailUrl ?? photo.url} at={photo.createdAt} size={size} label={`${section.title} photo`} onPress={() => setShown(photo.id)} />
              ))}
              {queued.map((photo) => (
                <PhotoTile
                  key={photo.key}
                  uri={photo.uri}
                  note={photo.error ? 'Not applied' : photo.progress > 0 ? `${Math.round(photo.progress * 100)}%` : 'Waiting'}
                  dim
                  size={size}
                  label={`${section.title} photo`}
                  onPress={() => setShown(photo.key)}
                />
              ))}
            </View>
          </View>
        );
      })}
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

function photoWhen(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  const day = new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (day === today) return `Today, ${time}`;
  if (today - day === 86_400_000) return `Yesterday, ${time}`;
  return `${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`;
}

export function PhotoViewer({ userId, ticketId, pages, startKey, onClose }: { userId: string; ticketId: string; pages: Page[]; startKey: string | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const [frame, setFrame] = useState({ width: window.width, height: window.height });
  const more = useRef<SheetHandle>(null);
  const confirm = useRef<SheetHandle>(null);
  const list = useRef<FlatList<Page>>(null);
  const strip = useRef<ScrollView>(null);
  const [state, setState] = useState<{ key: string | null; index: number }>({ key: startKey, index: 0 });
  const [chrome, setChrome] = useState(true);
  const [zoomed, setZoomed] = useState(false);
  const [fade] = useState(() => new RNAnimated.Value(1));
  const index = keepPage(pages, state.key ?? startKey, state.index);
  const current = index >= 0 ? pages[index] : undefined;
  const width = frame.width;

  // The list changed under the viewer (a move or a remove): keep the same photo, or close
  useEffect(() => {
    if (startKey && pages.length === 0) onClose();
  }, [onClose, pages.length, startKey]);

  // A tap shows or hides the controls, like Google Photos
  useEffect(() => {
    RNAnimated.timing(fade, { toValue: chrome ? 1 : 0, duration: 160, useNativeDriver: true }).start();
  }, [chrome, fade]);

  if (!startKey || !current) return null;
  const target = current.kind === 'stored' ? { attachmentId: current.photo.id } : { queuedRowId: current.photo.row.id };
  const canMove = current.kind === 'queued' || Boolean(current.photo.canMove);
  const canRemove = current.kind === 'queued' || Boolean(current.photo.canRemove);
  const other = current.group === 'BEFORE' ? 'AFTER' : 'BEFORE';
  const otherWord = other === 'BEFORE' ? 'Before' : 'After';
  const uriOf = (page: Page) => (page.kind === 'stored' ? page.photo.url : page.photo.uri);
  const thumbOf = (page: Page) => (page.kind === 'stored' ? (page.photo.thumbnailUrl ?? page.photo.url) : page.photo.uri);
  const who = current.kind === 'stored' ? (current.photo.uploadedBy?.name ?? null) : 'You';
  const when = current.kind === 'stored' ? photoWhen(current.photo.createdAt) : 'Waiting to send';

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
    more.current?.close();
    const ok = await queuePhotoMove(userId, ticketId, target, other);
    if (!ok) {
      haptic.warning();
      return showToast('This photo is sending', { kind: 'err', description: 'Try again in a moment' });
    }
    haptic.tick();
    showToast(`Moved to ${otherWord}`);
  };
  const remove = async () => {
    confirm.current?.close();
    const ok = await queuePhotoRemove(userId, ticketId, target);
    if (!ok) {
      haptic.warning();
      return showToast('This photo is sending', { kind: 'err', description: 'Try again in a moment' });
    }
    showToast('Photo removed');
    setState({ key: null, index });
  };

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <GestureHandlerRootView style={styles.viewer}>
        {/* A Modal is its own window: the app's sheets open behind it, so the viewer hosts its own */}
        <BottomSheetModalProvider>
          <View style={StyleSheet.absoluteFill} onLayout={(event) => setFrame({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}>
            <FlatList
              ref={list}
              data={pages}
              keyExtractor={(page) => page.key}
              horizontal
              pagingEnabled
              scrollEnabled={!zoomed}
              showsHorizontalScrollIndicator={false}
              initialScrollIndex={index}
              getItemLayout={(_, at) => ({ length: width, offset: width * at, index: at })}
              onMomentumScrollEnd={onSettled}
              extraData={`${index}:${width}:${frame.height}`}
              renderItem={({ item, index: at }) => (
                <ZoomableImage
                  uri={uriOf(item)}
                  width={width}
                  height={frame.height}
                  label={`${item.group === 'BEFORE' ? 'Before' : 'After'} photo`}
                  active={at === index}
                  onTap={() => setChrome((shown) => !shown)}
                  onZoomChange={setZoomed}
                />
              )}
            />
          </View>

          <RNAnimated.View pointerEvents={chrome ? 'box-none' : 'none'} style={[styles.viewerTop, { paddingTop: insets.top + 6, opacity: fade }]}>
            <Pressable onPress={onClose} hitSlop={4} style={styles.roundButton} accessibilityRole="button" accessibilityLabel="Close the photo">
              <X size={22} color="#ffffff" strokeWidth={2.2} />
            </Pressable>
            <View style={styles.viewerHeading}>
              <Text style={styles.viewerTitle}>{current.group === 'BEFORE' ? 'Before' : 'After'}</Text>
              <Text style={styles.viewerCount}>{pageLabel(index, pages.length)}</Text>
            </View>
            {canMove || canRemove ? (
              <Pressable onPress={() => more.current?.open()} hitSlop={4} style={styles.roundButton} accessibilityRole="button" accessibilityLabel="More for this photo">
                <MoreHorizontal size={22} color="#ffffff" strokeWidth={2.4} />
              </Pressable>
            ) : (
              <View style={styles.roundSpacer} />
            )}
          </RNAnimated.View>

          <RNAnimated.View pointerEvents={chrome ? 'box-none' : 'none'} style={[styles.viewerBottom, { paddingBottom: insets.bottom + 12, opacity: fade }]}>
            <View style={styles.viewerWho}>
              {who ? <Text style={styles.viewerName}>{who}</Text> : null}
              <Text style={styles.viewerWhen}>{when}</Text>
            </View>
            <ScrollView ref={strip} horizontal contentContainerStyle={styles.strip} showsHorizontalScrollIndicator={false}>
              {pages.map((page, at) => (
                <Pressable key={page.key} onPress={() => goTo(at)} accessibilityRole="imagebutton" accessibilityLabel={`${page.group === 'BEFORE' ? 'Before' : 'After'} photo ${pageLabel(at, pages.length)}`}>
                  <Image source={{ uri: thumbOf(page) }} style={[styles.stripThumb, at === index && styles.stripOn]} />
                  <Text style={styles.stripBadge} maxFontSizeMultiplier={1.2}>{page.group === 'BEFORE' ? 'B' : 'A'}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </RNAnimated.View>

          <Sheet ref={more}>
            {canMove ? (
              <Pressable onPress={() => void move()} style={({ pressed }) => [styles.sheetRow, pressed && { backgroundColor: ui.softPress }]} accessibilityRole="button">
                <View style={styles.sheetIcon}>
                  <ArrowLeftRight size={20} color={ui.navy} strokeWidth={2} />
                </View>
                <Text style={styles.sheetLabel}>Move to {otherWord}</Text>
              </Pressable>
            ) : null}
            {canRemove ? (
              <Pressable
                onPress={() => {
                  more.current?.close();
                  confirm.current?.open();
                }}
                style={({ pressed }) => [styles.sheetRow, pressed && { backgroundColor: ui.softPress }]}
                accessibilityRole="button"
              >
                <View style={[styles.sheetIcon, { backgroundColor: ui.lateBg }]}>
                  <Trash2 size={20} color={ui.lateFg} strokeWidth={2} />
                </View>
                <Text style={[styles.sheetLabel, { color: ui.lateFg }]}>Remove photo</Text>
              </Pressable>
            ) : null}
          </Sheet>
          <ConfirmSheet
            ref={confirm}
            icon={Trash2}
            title="Remove this photo?"
            body="The chief won’t see it. You can’t undo this."
            confirmLabel="Remove photo"
            tone="danger"
            onConfirm={() => void remove()}
            onCancel={() => confirm.current?.close()}
          />
        </BottomSheetModalProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}

type InfoRow = { label: string; value: string | null | undefined; note?: string | null; late?: boolean; mono?: boolean };

export function InfoTab({ ticket }: { ticket: TicketView | TicketDetail }) {
  const groups: InfoRow[][] = [
    [
      { label: 'Truck', value: ticket.vehicleModel },
      { label: 'Driver', value: ticket.driverName },
      { label: 'Garage', value: ticket.garageLocation },
      { label: 'Odometer', value: ticket.odometerReading != null ? `${ticket.odometerReading.toLocaleString('en-US')} km` : null, note: 'When it came in' },
    ],
    [
      { label: 'Priority', value: priorityLabel(ticket.priority) },
      {
        label: 'Due',
        value: ticket.dueAt ? new Date(ticket.dueAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : null,
        note: ticket.dueAtSource === 'MANUAL' ? 'Set by hand' : ticket.dueAtSource ? `Set by priority, ${priorityLabel(ticket.priority)}` : null,
        late: Boolean(lateText(ticket)),
      },
      { label: 'Mechanics', value: ticket.mechanics.map((mechanic) => mechanicWithOrigin(mechanic, { id: ticket.garage?.id, name: ticket.garage?.name ?? ticket.garageLocation })).join('\n') },
      { label: 'Repair no.', value: ticket.repairNumber, mono: true },
    ],
  ];
  return (
    <View style={styles.stack}>
      {groups.map((rows, group) => (
        <Card key={group}>
          {rows
            .filter((row) => row.value)
            .map((row, index) => (
              <View key={row.label}>
                {index > 0 ? <Divider inset={16} /> : null}
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>{row.label}</Text>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.infoValue, row.mono && { fontFamily: 'monospace' }, row.late && { color: ui.lateFg, fontWeight: '600' }]}>{row.value}</Text>
                    {row.note ? <Text style={type.cap}>{row.note}</Text> : null}
                  </View>
                </View>
              </View>
            ))}
        </Card>
      ))}
    </View>
  );
}

function monthsAgo(iso: string, now: Date = new Date()): string {
  const days = Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000);
  if (days < 1) return 'today';
  if (days < 31) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  const months = Math.floor(days / 30.4);
  return months < 12 ? `${months} ${months === 1 ? 'month' : 'months'} ago` : `${Math.floor(months / 12)} y ago`;
}

function eventIcon(kind: string): LucideIcon {
  if (kind.startsWith('ATTACHMENT')) return Camera;
  if (kind.startsWith('STEP')) return ListChecks;
  if (kind.startsWith('TRANSFER') || kind.startsWith('MECHANIC')) return ArrowLeftRight;
  if (kind.startsWith('STATUS')) return ArrowRight;
  return Circle;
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
            <Pressable key={key} onPress={() => setView(key)} hitSlop={4} style={[styles.segmentButton, view === key && styles.segmentOn]} accessibilityRole="tab" accessibilityState={{ selected: view === key }}>
              <Text style={[styles.segmentText, view === key && { color: ui.ink }]}>{key === 'truck' ? 'This truck' : 'This repair'}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {offline ? <Text style={type.cap}>History needs a connection.</Text> : null}
      {error ? <ErrorLine message={error} onRetry={() => setError(null)} /> : null}
      {!offline && !error && ((view === 'truck' && !truck) || (view === 'repair' && !events)) ? <SkeletonRows count={3} /> : null}
      {view === 'truck' && truck && facts ? (
        <>
          {facts.lines.length > 0 ? (
            <View style={styles.came}>
              <History size={18} color={ui.soonFg} strokeWidth={2.2} />
              <Text style={styles.cameText}>{facts.lines.join('. ')}.</Text>
            </View>
          ) : null}
          {truck.length === 0 ? <EmptyState icon={History} title="No earlier repairs" body="This is the first repair on this truck." /> : null}
          {truck.map((row) => {
            const same = facts.sameArea(row);
            const fixes = row.issues.map((issue) => issue.resolutionNote).filter(Boolean);
            const at = row.closedAt ?? row.createdAt;
            return (
              <Card key={row.id} style={styles.past}>
                <View style={styles.pastHead}>
                  <Text style={styles.pastDate}>{new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</Text>
                  <Text style={type.cap}>{monthsAgo(at)}</Text>
                  {row.issues[0]?.categoryName ? (
                    <Text style={[styles.area, same && styles.areaSame]} maxFontSizeMultiplier={1.3}>
                      {row.issues[0].categoryName}
                      {same ? ' · same area' : ''}
                    </Text>
                  ) : null}
                </View>
                {row.issues.map((issue, index) => (
                  <Text key={index} style={styles.pastIssue}>
                    {issueText(issue.description)}
                  </Text>
                ))}
                {fixes.length > 0 ? <Text style={type.row}>{fixes.join('. ')}</Text> : null}
                <Text style={styles.pastNumber}>
                  {row.repairNumber} · {row.garageName}
                </Text>
              </Card>
            );
          })}
        </>
      ) : null}
      {view === 'repair' && events ? (
        <Card style={{ padding: 16 }}>
          {events.map((event, index) => {
            const Icon = eventIcon(event.type);
            return (
            <View key={event.id} style={styles.rail}>
              {index < events.length - 1 ? <View style={styles.railLine} /> : null}
              <View style={styles.railDot}>
                <Icon size={13} color={ui.navy} strokeWidth={2.2} />
              </View>
              <View style={{ flex: 1, minWidth: 0, paddingBottom: 16 }}>
                <Text style={[type.body, { fontWeight: '600' }]}>{eventTitle(event)}</Text>
                <Text style={type.cap}>
                  {event.actor?.name ?? 'System'} · {photoWhen(event.at)}
                </Text>
                {event.note ? <Text style={styles.note}>“{event.note}”</Text> : null}
              </View>
            </View>
            );
          })}
        </Card>
      ) : null}
    </View>
  );
}


const styles = StyleSheet.create({
  stack: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 24, gap: 12 },
  photoGroup: { gap: 8, marginTop: 4 },
  photoHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 8, paddingHorizontal: 4 },
  needed: { marginLeft: 'auto', fontSize: 13, fontWeight: '600', color: ui.soonFg },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  infoLabel: { minWidth: 84, maxWidth: '40%', flexShrink: 0, fontSize: 14, color: ui.muted },
  rail: { flexDirection: 'row', gap: 12 },
  railLine: { position: 'absolute', left: 11, top: 24, bottom: 0, width: 2, backgroundColor: ui.ringTrack },
  railDot: { width: 24, height: 24, borderRadius: 12, backgroundColor: ui.soft, alignItems: 'center', justifyContent: 'center' },
  came: { flexDirection: 'row', gap: 10, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: ui.backRing, backgroundColor: '#fff8e1' },
  cameText: { flex: 1, fontSize: 14, fontWeight: '600', lineHeight: 20, color: '#5c3800' },
  past: { padding: 14, gap: 4 },
  pastHead: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  pastDate: { fontSize: 14, fontWeight: '600', color: ui.ink },
  pastIssue: { fontSize: 15, fontWeight: '500', color: ui.ink },
  pastNumber: { fontFamily: 'monospace', fontSize: 12, color: ui.mutedStrong, marginTop: 2 },
  area: { marginLeft: 'auto', fontSize: 12, fontWeight: '600', color: ui.body, backgroundColor: ui.soft, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden', flexShrink: 1 },
  areaSame: { color: ui.soonFg, backgroundColor: ui.soonBg },
  viewer: { flex: 1, backgroundColor: '#05070f' },
  viewerTop: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 10, backgroundColor: 'rgba(5,7,15,0.55)' },
  viewerHeading: { flex: 1, alignItems: 'center' },
  viewerTitle: { color: '#ffffff', fontSize: 16, fontWeight: '600' },
  viewerCount: { color: 'rgba(255,255,255,0.7)', fontSize: 12, marginTop: 1 },
  roundButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  roundSpacer: { width: 44, height: 44 },
  viewerBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 12, backgroundColor: 'rgba(5,7,15,0.55)' },
  viewerWho: { paddingHorizontal: 16, gap: 2 },
  viewerName: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
  viewerWhen: { color: 'rgba(255,255,255,0.65)', fontSize: 13 },
  strip: { gap: 8, paddingHorizontal: 16, paddingTop: 12 },
  stripThumb: { width: 56, height: 56, borderRadius: 10, opacity: 0.6 },
  stripOn: { opacity: 1, borderWidth: 2, borderColor: ui.gold },
  stripBadge: { position: 'absolute', left: 4, bottom: 4, fontSize: 10, fontWeight: '700', color: '#ffffff', backgroundColor: 'rgba(5,7,15,0.7)', borderRadius: 4, paddingHorizontal: 4, overflow: 'hidden' },
  sheetRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 14, marginHorizontal: -12, paddingHorizontal: 12, borderRadius: 14 },
  sheetIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: ui.soft, alignItems: 'center', justifyContent: 'center' },
  sheetLabel: { flex: 1, minWidth: 0, fontSize: 16, fontWeight: '600', color: ui.ink },
  infoRow: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: TOUCH, alignItems: 'flex-start' },
  infoValue: { flex: 1, fontSize: 15, color: ui.ink },
  segment: { flexDirection: 'row', backgroundColor: ui.chip, borderRadius: 999, padding: 4, minHeight: TOUCH },
  segmentButton: { flex: 1, minHeight: 40, paddingVertical: 6, paddingHorizontal: 8, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: ui.card },
  segmentText: { fontSize: 14, fontWeight: '600', color: ui.mutedStrong },
  note: { fontSize: 14, color: ui.body, marginTop: 2 },
});
