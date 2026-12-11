import { useFocusEffect } from '@react-navigation/native';
import { ChevronRight, Users } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FreshnessCaption } from '../components/FreshnessCaption';
import { ReassignSheet } from '../components/ticket/ReassignSheet';
import type { useTeam } from '../hooks/useTeam';
import { ago, initials } from '../logic/format';
import { duePill } from '../logic/myTickets';
import { hasKey } from '../logic/permissions';
import { jobState, type TeamPerson, type TeamTicket, type TeamTone } from '../logic/team';
import { useVrmsSession } from '../session';
import { showNeedsConnection } from '../ui/feedback';
import { Card, Divider, DueTag, EmptyState, ErrorLine, Plate, Row, SectionHead, SkeletonRows } from '../ui/primitives';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { ICON, TOUCH, ui } from '../ui/tokens';

// D4b M1: the chief's Team. A line of numbers, the jobs nobody holds (with Assign), then the
// mechanics, late first; a tap on one opens their jobs. The chief's own jobs are in My work.

const TONE: Record<TeamTone, { backgroundColor: string; color: string }> = {
  late: { backgroundColor: ui.lateBg, color: ui.lateFg },
  soon: { backgroundColor: ui.soonBg, color: ui.soonFg },
  ok: { backgroundColor: ui.okBg, color: ui.ok },
  plain: { backgroundColor: ui.soft, color: ui.body },
};

export function TeamView({ data, open, onAll }: { data: ReturnType<typeof useTeam>; open: (ticket: { id: string }) => void; onAll?: (filter: 'all' | 'late') => void }) {
  const { userId, offline, permissions } = useVrmsSession();
  const { team, refresh } = data;
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [assigning, setAssigning] = useState<TeamTicket | null>(null);
  const jobSheet = useRef<SheetHandle>(null);
  const peopleSheet = useRef<SheetHandle>(null);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  // The sheet mounts with its job, then opens
  useEffect(() => {
    if (assigning) peopleSheet.current?.open();
  }, [assigning]);

  if (!team) return data.error ? <ErrorLine message={data.error} onRetry={() => void refresh()} /> : <SkeletonRows />;

  const { stats, nobody, people } = team;
  const assign = () => {
    if (offline) return showNeedsConnection();
    if (nobody.length === 1) setAssigning({ ...nobody[0] });
    else jobSheet.current?.open();
  };
  const toggle = (id: string) =>
    setOpened((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <>
      <FreshnessCaption fetchedAt={data.fetchedAt} failed={Boolean(data.error)} offline={offline || data.offline} onRetry={() => void refresh()} />
      <View style={styles.stats}>
        <Stat count={stats.open} label="open" onPress={onAll ? () => onAll('all') : undefined} />
        <Stat count={stats.late} label="late" color={stats.late > 0 ? ui.lateFg : undefined} onPress={onAll ? () => onAll('late') : undefined} />
        <Stat count={stats.nobody} label="nobody on it" />
        <Stat count={stats.free} label="free" color={stats.free > 0 ? ui.ok : undefined} />
      </View>
      {nobody.length > 0 ? (
        <>
          <SectionHead
            title="Nobody on it"
            count={nobody.length}
            action={hasKey(permissions, 'ticket.assign') ? { label: 'Assign', hint: 'Assign a job nobody is on', onPress: assign } : undefined}
          />
          <Card style={styles.inset}>
            <Jobs jobs={nobody} onPress={open} />
          </Card>
        </>
      ) : null}
      {onAll ? (
        <Card style={[styles.inset, { marginTop: 12 }]}>
          <Row label="All open tickets" onPress={() => onAll('all')}>
            <Text style={styles.allLink}>All open tickets</Text>
            <Text style={styles.small}>{stats.open}</Text>
            <ChevronRight size={ICON.lg} color={ui.faint} strokeWidth={ICON.stroke} />
          </Row>
        </Card>
      ) : null}
      <SectionHead title="Mechanics" count={people.length} />
      {people.length === 0 ? (
        <EmptyState icon={Users} title="No mechanics yet" body="People who can take repairs show here." />
      ) : (
        <Card style={styles.inset}>
          {people.map((person, index) => (
            <View key={person.id}>
              {index > 0 ? <Divider inset={74} /> : null}
              <PersonRow person={person} expanded={opened.has(person.id)} onPress={() => toggle(person.id)} open={open} />
            </View>
          ))}
        </Card>
      )}
      <Sheet ref={jobSheet} title="Assign which job?">
        <Jobs
          jobs={nobody}
          onPress={(ticket) => {
            jobSheet.current?.close();
            setAssigning({ ...ticket });
          }}
        />
      </Sheet>
      {assigning ? <ReassignSheet key={assigning.id} sheetRef={peopleSheet} ticket={assigning} userId={userId} offline={offline} onDone={() => void refresh()} /> : null}
    </>
  );
}

function Stat({ count, label, color = ui.inkSoft, onPress }: { count: number; label: string; color?: string; onPress?: () => void }) {
  const text = (
    <Text style={[styles.stat, { color }, onPress && styles.statLink]}>
      <Text style={{ fontWeight: '700' }}>{count}</Text> {label}
    </Text>
  );
  if (!onPress) return text;
  // The open and late counts open the All open list
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${count} ${label}, see the list`} hitSlop={8}>
      {text}
    </Pressable>
  );
}

function Jobs({ jobs, onPress }: { jobs: TeamTicket[]; onPress: (ticket: TeamTicket) => void }) {
  return (
    <>
      {jobs.map((job, index) => (
        <View key={job.id}>
          {index > 0 ? <Divider inset={16} /> : null}
          <Row label={`${job.vehiclePlate}, ${job.issueDescription}`} onPress={() => onPress(job)}>
            <View style={styles.middle}>
              <Plate plate={job.vehiclePlate} />
              <Text style={styles.line} numberOfLines={2}>
                {job.issueDescription}
              </Text>
              {job.createdAt ? <Text style={styles.small}>Opened {ago(job.createdAt)}</Text> : null}
            </View>
            <DueTag pill={duePill(job)} />
          </Row>
        </View>
      ))}
    </>
  );
}

function PersonRow({ person, expanded, onPress, open }: { person: TeamPerson; expanded: boolean; onPress: () => void; open: (ticket: { id: string }) => void }) {
  const { backgroundColor, color } = TONE[person.chip.tone];
  const body = (
    <>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{initials(person.name)}</Text>
      </View>
      <View style={styles.middle}>
        <Text style={styles.name}>
          {person.name}
        </Text>
        <Text style={styles.line}>
          {person.line}
        </Text>
      </View>
      <Text style={[styles.chip, { backgroundColor, color }]} maxFontSizeMultiplier={1.3}>
        {person.chip.text}
      </Text>
    </>
  );
  // Nothing to open on someone with no jobs
  if (person.jobs.length === 0) return <View style={styles.person}>{body}</View>;
  return (
    <>
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [styles.person, pressed && { backgroundColor: ui.softPress }]}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${person.name}, ${person.chip.text}, ${person.line}`}
      >
        {body}
      </Pressable>
      {expanded
        ? person.jobs.map((job) => (
            <Pressable key={job.id} onPress={() => open(job)} style={({ pressed }) => [styles.job, pressed && { backgroundColor: ui.soft }]} accessibilityRole="button" accessibilityLabel={`Open ${job.vehiclePlate}, ${job.issueDescription}`}>
              <View style={styles.middle}>
                <Plate plate={job.vehiclePlate} size={14} />
                <Text style={styles.line} numberOfLines={2}>
                  {job.issueDescription}
                </Text>
                <Text style={styles.small}>{jobState(job)}</Text>
              </View>
              <DueTag pill={duePill(job)} />
            </Pressable>
          ))
        : null}
    </>
  );
}

const styles = StyleSheet.create({
  inset: { marginHorizontal: 16 },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginHorizontal: 16, marginTop: 12 },
  stat: { fontSize: 13, fontWeight: '600', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: ui.tabLine, backgroundColor: ui.card, overflow: 'hidden' },
  statLink: { borderColor: ui.navyTint },
  allLink: { flex: 1, fontSize: 15, fontWeight: '600', color: ui.ink },
  middle: { flex: 1, minWidth: 0 },
  line: { fontSize: 14, color: ui.body, marginTop: 2 },
  small: { fontSize: 13, color: ui.muted, marginTop: 2 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 12, minHeight: 72 },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 14, fontWeight: '700', color: ui.navy },
  name: { fontSize: 16, fontWeight: '600', color: ui.ink },
  chip: { fontSize: 12, fontWeight: '600', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, overflow: 'hidden' },
  job: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: TOUCH, paddingLeft: 74, paddingRight: 16, paddingVertical: 10, backgroundColor: ui.softPress, borderTopWidth: 1, borderTopColor: ui.hairline },
});
