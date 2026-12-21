import { ArrowLeft, BookOpen, ChevronRight, Search as SearchIcon, X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { isOfflineError, vrmsApi } from '../api/client';
import { doneLine, duePill, mergeServerDone, searchCache, searchLine, type SearchResult, type SearchTab } from '../logic/myTickets';
import { knowledgeOn } from '../logic/knownFixes';
import { openSearchParams, otherOpenHits, showsOpenList } from '../logic/openTickets';
import type { RepairsScreenProps } from '../navigation';
import { readCachedTickets } from '../repositories/ticketCache';
import { useVrmsSession } from '../session';
import type { TicketPage, TicketView } from '../types';
import { Card, Divider, DueTag, EmptyState, IconButton, OfflinePill, Plate, Row, SectionHead, StatusPill } from '../ui/primitives';
import { ICON, TOUCH, radius, type, ui } from '../ui/tokens';
import { formatDay } from '../logic/format';

// VRMS spec 0035 child 0002, AC-12: one field over the cached To do, Waiting and Done (plate,
// repair number, issue text), grouped by tab; online, older closed tickets from the server's
// history (plate and repair number only) join Done.

const GROUPS: { key: SearchTab; title: string }[] = [
  { key: 'toDo', title: 'To do' },
  { key: 'waiting', title: 'Waiting' },
  { key: 'done', title: 'Done' },
];

const NONE: TicketView[] = [];

export function SearchScreen({ navigation }: RepairsScreenProps<'Search'>) {
  const { userId, offline, permissions } = useVrmsSession();
  const insets = useSafeAreaInsets();
  const [term, setTerm] = useState('');
  const [entries, setEntries] = useState<{ ticket: TicketView; lists: string[] }[]>([]);
  // Each answer keeps the word it was asked for; it is used only while that word is still typed
  const [server, setServer] = useState<{ term: string; hits: TicketView[] } | null>(null);
  const [serverOffline, setServerOffline] = useState(false);
  // A chief (ticket.view_all) also finds anyone's open ticket by plate, as the web's All open
  const [openHits, setOpenHits] = useState<{ term: string; hits: TicketView[] } | null>(null);
  const seesAll = showsOpenList(permissions);
  const latest = useRef(0);

  useEffect(() => {
    void readCachedTickets(userId).then(setEntries).catch(() => undefined);
  }, [userId]);

  useEffect(() => {
    const trimmed = term.trim();
    const request = ++latest.current;
    if (trimmed.length < 2 || offline) return;
    const timer = setTimeout(() => {
      vrmsApi
        .get<TicketPage>('/vrms/repairs/history', { params: { search: trimmed, page: 1, limit: 20 } })
        .then(({ data }) => {
          if (request === latest.current) {
            setServer({ term: trimmed, hits: data.data });
            setServerOffline(false);
          }
        })
        .catch((error: unknown) => {
          if (request !== latest.current) return;
          if (isOfflineError(error)) setServerOffline(true);
          setServer({ term: trimmed, hits: [] });
        });
      if (seesAll) {
        vrmsApi
          .get<TicketPage>('/vrms/repairs', { params: openSearchParams(trimmed) })
          .then(({ data }) => {
            if (request === latest.current) setOpenHits({ term: trimmed, hits: data.data });
          })
          .catch(() => {
            if (request === latest.current) setOpenHits({ term: trimmed, hits: [] });
          });
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [offline, seesAll, term]);

  const trimmedTerm = term.trim();
  const online = trimmedTerm.length >= 2 && !offline;
  const serverHits = (online && server?.term === trimmedTerm ? server.hits : null) ?? NONE;
  const openHitsNow = (online && openHits?.term === trimmedTerm ? openHits.hits : null) ?? NONE;
  // Waiting for the server's answer to this word: no "No matches" yet
  const searching = online && (server?.term !== trimmedTerm || (seesAll && openHits?.term !== trimmedTerm));

  const result: SearchResult = useMemo(() => mergeServerDone(searchCache(entries, term), serverHits), [entries, serverHits, term]);
  const others = useMemo(
    () => (online ? otherOpenHits([...result.toDo, ...result.waiting, ...result.done], openHitsNow) : []),
    [online, openHitsNow, result],
  );
  const total = result.toDo.length + result.waiting.length + result.done.length + others.length;
  const open = (ticket: TicketView) => navigation.navigate('Ticket', { ticketId: ticket.id, from: 'Repairs' });

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <View style={styles.bar}>
        <IconButton icon={ArrowLeft} label="Back to Repairs" tone="plain" onPress={() => navigation.goBack()} />
        <View style={styles.field}>
          <SearchIcon size={ICON.md} color={ui.muted} />
          <TextInput
            value={term}
            onChangeText={setTerm}
            placeholder={seesAll ? "Plate or repair number, any open ticket" : "Plate, repair number or issue"}
            placeholderTextColor={ui.muted}
            autoFocus
            autoCapitalize="characters"
            returnKeyType="search"
            style={styles.input}
            accessibilityLabel="Search your repairs"
          />
          {term ? (
            <Pressable onPress={() => setTerm('')} accessibilityRole="button" accessibilityLabel="Clear the search" hitSlop={15}>
              <X size={ICON.md} color={ui.muted} />
            </Pressable>
          ) : null}
        </View>
      </View>
      {offline || serverOffline ? (
        <View style={styles.offline}>
          <OfflinePill />
          <Text style={styles.offlineText}>Searching this phone only</Text>
        </View>
      ) : null}
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
        {knowledgeOn(permissions) ? (
          <Card style={[styles.inset, { marginTop: 8 }]}>
            <Row label="Search guides" onPress={() => navigation.navigate('KnownFixes', { q: term.trim() || undefined })}>
              <BookOpen size={ICON.md} color={ui.navy} />
              <Text style={styles.guides}>{term.trim() ? `Search guides for “${term.trim()}”` : 'Search guides'}</Text>
              <ChevronRight size={ICON.md} color={ui.faint} />
            </Row>
          </Card>
        ) : null}
        {searching && total === 0 ? <Text style={styles.searching} accessibilityLiveRegion="polite">Searching…</Text> : null}
        {term.trim() && total === 0 && !searching ? <EmptyState icon={SearchIcon} title="No matches" body="Try the plate or the repair number." /> : null}
        {GROUPS.filter((group) => result[group.key].length > 0).map((group) => (
          <View key={group.key}>
            <SectionHead title={group.title} count={result[group.key].length} />
            <Card style={styles.inset}>
              {result[group.key].map((ticket, index) => (
                <View key={ticket.id}>
                  {index > 0 ? <Divider inset={16} /> : null}
                  <Row label={`${ticket.vehiclePlate}, ${searchLine(ticket)}`} onPress={() => open(ticket)}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <View style={styles.top}>
                        <Plate plate={ticket.vehiclePlate} />
                        {group.key === 'done' ? null : (
                          <StatusPill status={ticket.status} />
                        )}
                      </View>
                      <Text style={styles.line} numberOfLines={2}>
                        <Marked text={searchLine(ticket)} term={term} />
                      </Text>
                      {group.key === 'done' ? <Text style={styles.done}>{doneLine(ticket)}</Text> : null}
                    </View>
                    {group.key === 'toDo' ? <DueTag pill={duePill(ticket)} /> : ticket.closedAt ? <Text style={type.cap}>{formatDay(ticket.closedAt)}</Text> : null}
                  </Row>
                </View>
              ))}
            </Card>
          </View>
        ))}
        {others.length > 0 ? (
          <View>
            <SectionHead title="Other open tickets" count={others.length} />
            <Card style={styles.inset}>
              {others.map((ticket, index) => (
                <View key={ticket.id}>
                  {index > 0 ? <Divider inset={16} /> : null}
                  <Row label={`${ticket.vehiclePlate}, ${searchLine(ticket)}`} onPress={() => open(ticket)}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <View style={styles.top}>
                        <Plate plate={ticket.vehiclePlate} />
                        <StatusPill status={ticket.status} />
                      </View>
                      <Text style={styles.line} numberOfLines={2}>
                        <Marked text={searchLine(ticket)} term={term} />
                      </Text>
                      <Text style={type.cap} numberOfLines={1}>
                        {ticket.mechanics.length ? ticket.mechanics.map((one) => one.name).join(', ') : 'Nobody on it'}
                      </Text>
                    </View>
                    <DueTag pill={duePill(ticket)} />
                  </Row>
                </View>
              ))}
            </Card>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

/** The issue with the searched words marked. */
function Marked({ text, term }: { text: string; term: string }) {
  const query = term.trim().toLowerCase();
  const at = query ? text.toLowerCase().indexOf(query) : -1;
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <Text style={styles.mark}>{text.slice(at, at + query.length)}</Text>
      {text.slice(at + query.length)}
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 8 },
  field: { flex: 1, minHeight: TOUCH, borderRadius: radius.field, backgroundColor: ui.chip, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, marginRight: 8 },
  input: { flex: 1, fontSize: 15, color: ui.ink, paddingVertical: 8 },
  offline: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingBottom: 4 },
  offlineText: { fontSize: 13, color: ui.muted },
  searching: { fontSize: 14, color: ui.muted, paddingHorizontal: 20, paddingTop: 16 },
  inset: { marginHorizontal: 16 },
  line: { fontSize: 14, color: ui.body, marginTop: 2 },
  done: { fontSize: 13, color: ui.ok, marginTop: 4, fontWeight: '600' },
  top: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  guides: { flex: 1, minWidth: 0, fontSize: 15, fontWeight: '600', color: ui.ink },
  mark: { backgroundColor: ui.soonBg, color: ui.ink },
});
