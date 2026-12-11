import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, CalendarClock, Inbox as InboxIcon, MoreHorizontal, Search as SearchIcon, UserRoundCog, X } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FreshnessCaption } from '../components/FreshnessCaption';
import { GaragePicker } from '../components/GaragePicker';
import { ReassignSheet } from '../components/ticket/ReassignSheet';
import { useGaragePick } from '../hooks/useGaragePick';
import { useOpenTickets } from '../hooks/useOpenTickets';
import { issueText } from '../logic/issueText';
import { duePill, priorityTag } from '../logic/myTickets';
import { lateCount, openEmptyText, openRowActions, openRows, type OpenFilter } from '../logic/openTickets';
import type { TeamTicket } from '../logic/team';
import type { RepairsScreenProps } from '../navigation';
import { useVrmsSession } from '../session';
import { showNeedsConnection } from '../ui/feedback';
import { Card, Divider, DueTag, EmptyState, ErrorLine, IconButton, OfflinePill, Plate, PriorityTag, Row, Segments, SkeletonRows, StatusPill } from '../ui/primitives';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { ICON, TOUCH, radius, ui } from '../ui/tokens';

// The chief's All open list (the web's "All open" preset), reached from Team. Late first, a plate
// filter, and each row's "…" holds Reassign and Move due date where the chief may use them.

export function OpenTicketsScreen({ navigation, route }: RepairsScreenProps<'OpenTickets'>) {
  const { userId, offline, permissions } = useVrmsSession();
  const insets = useSafeAreaInsets();
  const garages = useGaragePick(permissions);
  const data = useOpenTickets(garages.garage);
  const [filter, setFilter] = useState<OpenFilter>(route.params?.filter ?? 'all');
  const [term, setTerm] = useState('');
  const [acting, setActing] = useState<TeamTicket | null>(null);
  const [assigning, setAssigning] = useState<TeamTicket | null>(null);
  const actionSheet = useRef<SheetHandle>(null);
  const peopleSheet = useRef<SheetHandle>(null);
  const { refresh } = data;

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  // The people sheet mounts with its ticket, then opens
  useEffect(() => {
    if (assigning) peopleSheet.current?.open();
  }, [assigning]);

  const all = useMemo(() => data.tickets ?? [], [data.tickets]);
  const rows = useMemo(() => openRows(all, filter, term), [all, filter, term]);
  const late = useMemo(() => lateCount(all), [all]);
  const actions = acting ? openRowActions(acting, permissions) : null;
  const open = (ticket: TeamTicket) => navigation.navigate('Ticket', { ticketId: ticket.id, from: 'Repairs' });
  const empty = openEmptyText(filter, term);

  const more = (ticket: TeamTicket) => {
    setActing(ticket);
    actionSheet.current?.open();
  };
  const pick = (item: 'reassign' | 'moveDue') => {
    actionSheet.current?.close();
    if (!acting) return;
    if (offline) return showNeedsConnection();
    if (item === 'reassign') setAssigning({ ...acting });
    else navigation.navigate('DueDateForm', { ticketId: acting.id });
  };

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <View style={styles.bar}>
        <IconButton icon={ArrowLeft} label="Back to Repairs" tone="plain" onPress={() => navigation.goBack()} />
        <Text style={styles.title} accessibilityRole="header">
          All open
        </Text>
        {offline || data.offline ? <OfflinePill /> : null}
      </View>
      <Segments
        tabs={[
          { key: 'all', label: 'All', count: all.length },
          { key: 'late', label: 'Late', count: late },
        ]}
        current={filter}
        onChange={setFilter}
      />
      {garages.choices ? <GaragePicker choices={garages.choices} garageId={garages.garageId} onPick={garages.pick} /> : null}
      <View style={styles.field}>
        <SearchIcon size={ICON.md} color={ui.muted} strokeWidth={ICON.stroke} />
        <TextInput
          value={term}
          onChangeText={setTerm}
          placeholder="Plate or repair number"
          placeholderTextColor={ui.muted}
          autoCapitalize="characters"
          returnKeyType="search"
          style={styles.input}
          accessibilityLabel="Filter by plate"
        />
        {term ? (
          <Pressable onPress={() => setTerm('')} accessibilityRole="button" accessibilityLabel="Clear the filter" hitSlop={15}>
            <X size={ICON.md} color={ui.muted} strokeWidth={ICON.stroke} />
          </Pressable>
        ) : null}
      </View>
      <ScrollView
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={data.refreshing} onRefresh={() => void refresh(true)} colors={[ui.navy]} />}
      >
        <FreshnessCaption fetchedAt={data.fetchedAt} failed={Boolean(data.error) && all.length > 0} offline={offline || data.offline} onRetry={() => void refresh()} />
        {!data.tickets ? (
          data.error ? <ErrorLine message={data.error} onRetry={() => void refresh()} /> : <SkeletonRows />
        ) : rows.length === 0 ? (
          <EmptyState icon={term.trim() ? SearchIcon : InboxIcon} title={empty.title} body={empty.body} />
        ) : (
          <Card style={styles.inset}>
            {rows.map((ticket, index) => {
              const can = openRowActions(ticket, permissions);
              return (
                <View key={ticket.id}>
                  {index > 0 ? <Divider inset={16} /> : null}
                  <Row label={`${ticket.vehiclePlate}, ${issueText(ticket.issueDescription)}`} onPress={() => open(ticket)}>
                    <View style={styles.middle}>
                      <View style={styles.top}>
                        <Plate plate={ticket.vehiclePlate} />
                        <PriorityTag label={priorityTag(ticket.priority)} />
                        <StatusPill status={ticket.status} />
                      </View>
                      <Text style={styles.line} numberOfLines={2}>
                        {issueText(ticket.issueDescription)}
                      </Text>
                      <Text style={styles.small} numberOfLines={1}>
                        {[ticket.transferPending ? 'Asked to hand over' : '', ticket.mechanics.length ? ticket.mechanics.map((one) => one.name).join(', ') : 'Nobody on it'].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <DueTag pill={duePill(ticket)} />
                    {can.reassign || can.moveDue ? <IconButton icon={MoreHorizontal} label={`More for ${ticket.vehiclePlate}`} tone="plain" onPress={() => more(ticket)} /> : null}
                  </Row>
                </View>
              );
            })}
          </Card>
        )}
      </ScrollView>
      <Sheet ref={actionSheet} title={acting?.vehiclePlate}>
        {offline ? <Text style={styles.small}>Decisions need a connection</Text> : null}
        {actions?.reassign ? <ActionRow icon={UserRoundCog} label="Who’s on this job" hint="Add a helper or swap someone" onPress={() => pick('reassign')} /> : null}
        {actions?.moveDue ? <ActionRow icon={CalendarClock} label="Move due date" hint="Set a new date, with a reason" onPress={() => pick('moveDue')} /> : null}
      </Sheet>
      {assigning ? <ReassignSheet key={assigning.id} sheetRef={peopleSheet} ticket={assigning} userId={userId} offline={offline} onDone={() => void refresh()} /> : null}
    </View>
  );
}

function ActionRow({ icon: Icon, label, hint, onPress }: { icon: typeof UserRoundCog; label: string; hint: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.action, pressed && { backgroundColor: ui.softPress }]} accessibilityRole="button" accessibilityHint={hint}>
      <Icon size={ICON.lg} color={ui.navy} strokeWidth={ICON.stroke} />
      <View style={styles.middle}>
        <Text style={styles.actionLabel}>{label}</Text>
        <Text style={styles.small}>{hint}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingVertical: 8 },
  title: { flex: 1, fontSize: 22, fontWeight: '700', color: ui.ink },
  field: { minHeight: TOUCH, borderRadius: radius.field, backgroundColor: ui.chip, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, marginHorizontal: 16, marginTop: 10 },
  input: { flex: 1, fontSize: 15, color: ui.ink, paddingVertical: 8 },
  inset: { marginHorizontal: 16, marginTop: 8 },
  middle: { flex: 1, minWidth: 0 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  line: { fontSize: 14, color: ui.body, marginTop: 2 },
  small: { fontSize: 13, color: ui.muted, marginTop: 2 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 56, paddingVertical: 10 },
  actionLabel: { fontSize: 15, fontWeight: '600', color: ui.ink },
});
