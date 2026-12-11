import { ArrowLeft, BookOpen, ChevronRight, Search as SearchIcon, X } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { isOfflineError } from '../api/client';
import { fetchFixSystems, fetchKnownFixes, recordOffers } from '../api/endpoints';
import { headlineText, offersFor, savedRows } from '../logic/knownFixes';
import type { RepairsScreenProps } from '../navigation';
import { readKnowledgeEntries } from '../repositories/ticketCache';
import { useVrmsSession } from '../session';
import type { KnownFixRow, KnownFixSystem } from '../types';
import { Card, Divider, EmptyState, ErrorLine, IconButton, OfflinePill, Row, SkeletonRows } from '../ui/primitives';
import { ICON, TOUCH, radius, type, ui } from '../ui/tokens';

// VRMS spec 0044 AC-45 and AC-47: the Knowledge base on the phone. Active guides only, read only.
// Opened from an issue it lists that issue's matches; offline it lists the guides saved here.

export function KnownFixesScreen({ navigation, route }: RepairsScreenProps<'KnownFixes'>) {
  const { userId, offline } = useVrmsSession();
  const insets = useSafeAreaInsets();
  const { ticketId, issueId, q } = route.params ?? {};
  const [term, setTerm] = useState(q ?? '');
  const [system, setSystem] = useState<string | null>(null);
  const [systems, setSystems] = useState<KnownFixSystem[]>([]);
  const [rows, setRows] = useState<KnownFixRow[] | null>(null);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);
  const offered = useRef(false);

  useEffect(() => {
    if (offline) return;
    // The chips are a shortcut: without them the list still works
    void fetchFixSystems().then(setSystems).catch(() => undefined);
  }, [offline]);

  const load = useCallback(async () => {
    const request = ++latest.current;
    const words = term.trim();
    setFailed(false);
    const showSaved = async () => {
      const entries = await readKnowledgeEntries(userId).catch(() => []);
      if (request !== latest.current) return;
      setRows(savedRows(entries, words, system));
      setSaved(true);
    };
    if (offline) return showSaved();
    try {
      const found = await fetchKnownFixes({ q: words, issueId, system: system ?? undefined });
      if (request !== latest.current) return;
      setRows(found);
      setSaved(false);
      // AC-38: the matches this issue was shown, once per visit
      if (issueId && !words && !offered.current && found.length) {
        offered.current = true;
        void recordOffers(issueId, offersFor(found)).catch(() => undefined);
      }
    } catch (error) {
      if (request !== latest.current) return;
      if (isOfflineError(error)) return showSaved();
      setFailed(true);
    }
  }, [issueId, offline, system, term, userId]);

  useEffect(() => {
    // Typing waits 300 ms; everything else loads at once
    const timer = setTimeout(() => void load(), term.trim() ? 300 : 0);
    return () => clearTimeout(timer);
  }, [load, term]);

  const open = (entryId: string) => navigation.navigate('KnownFix', { entryId, ticketId, issueId });
  const matching = Boolean(issueId) && !term.trim() && !saved;

  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <View style={styles.bar}>
        <IconButton icon={ArrowLeft} label="Back" tone="plain" onPress={() => navigation.goBack()} />
        <Text style={styles.title} accessibilityRole="header">
          Knowledge base
        </Text>
      </View>
      <View style={styles.field}>
        <SearchIcon size={ICON.md} color={ui.muted} />
        <TextInput
          value={term}
          onChangeText={setTerm}
          maxLength={100}
          placeholder="What is the truck doing?"
          placeholderTextColor={ui.muted}
          returnKeyType="search"
          style={styles.input}
          accessibilityLabel="Search the knowledge base"
        />
        {term ? (
          <Pressable onPress={() => setTerm('')} accessibilityRole="button" accessibilityLabel="Clear the search" hitSlop={15}>
            <X size={ICON.md} color={ui.muted} />
          </Pressable>
        ) : null}
      </View>
      {systems.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
          {[{ id: '', name: 'All' }, ...systems].map((one) => {
            const on = (system ?? '') === one.id;
            return (
              <Pressable key={one.id || 'all'} onPress={() => setSystem(one.id || null)} style={[styles.chip, on && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
                <Text style={[styles.chipText, on && { color: '#ffffff' }]} maxFontSizeMultiplier={1.3}>
                  {one.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
        {saved ? (
          <View style={styles.offline}>
            <OfflinePill />
            <Text style={type.cap}>Guides saved on this phone</Text>
          </View>
        ) : null}
        {matching && rows?.length ? <Text style={styles.matching}>Best matches for this issue</Text> : null}
        {failed ? <ErrorLine message="Couldn’t load the knowledge base." onRetry={() => void load()} /> : null}
        {!failed && !rows ? <SkeletonRows count={4} /> : null}
        {!failed && rows && rows.length === 0 ? (
          saved ? (
            <EmptyState icon={BookOpen} title="Needs a connection" body="Only the guides on your open repairs are saved on this phone." />
          ) : (
            <EmptyState icon={BookOpen} title="No guide matches" body="Try other words, or another system." />
          )
        ) : null}
        {!failed && rows && rows.length > 0 ? (
          <Card style={styles.inset}>
            {rows.map((row, index) => (
              <View key={row.id}>
                {index > 0 ? <Divider inset={16} /> : null}
                <Row label={`${row.name}, ${headlineText(row.fixedFirstTime)}`} onPress={() => open(row.id)}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.name}>{row.name}</Text>
                    {row.component ? <Text style={type.cap}>{row.component.name}</Text> : null}
                    <Text style={[styles.headline, row.fixedFirstTime == null && { color: ui.muted, fontWeight: '400' }]}>{headlineText(row.fixedFirstTime)}</Text>
                  </View>
                  <ChevronRight size={ICON.md} color={ui.faint} />
                </Row>
              </View>
            ))}
          </Card>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4 },
  title: { fontSize: 20, fontWeight: '700', color: ui.ink },
  field: { minHeight: TOUCH, marginHorizontal: 16, borderRadius: radius.field, backgroundColor: ui.chip, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14 },
  input: { flex: 1, fontSize: 15, color: ui.ink, paddingVertical: 8 },
  chipRow: { flexGrow: 0 },
  chips: { paddingHorizontal: 16, paddingTop: 10, gap: 8 },
  chip: { minHeight: TOUCH - 8, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: ui.card, borderWidth: 1, borderColor: ui.trackerIdle, justifyContent: 'center' },
  chipOn: { backgroundColor: ui.navy, borderColor: ui.navy },
  chipText: { fontSize: 14, fontWeight: '600', color: ui.ink },
  offline: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingTop: 10 },
  matching: { fontSize: 13, fontWeight: '600', color: ui.mutedStrong, paddingHorizontal: 20, paddingTop: 12 },
  inset: { marginHorizontal: 16, marginTop: 10 },
  name: { fontSize: 15, fontWeight: '600', color: ui.ink },
  headline: { fontSize: 13, fontWeight: '600', color: ui.ok, marginTop: 2 },
});
