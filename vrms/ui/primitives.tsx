import { Check, Clock, WifiOff, type LucideIcon } from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { priorityLabel, statusGroup, statusLabel, type StatusGroup } from '../logic/moves';
import type { DueChip as DueChipValue, DuePill } from '../logic/myTickets';
import { ICON, TOUCH, radius, type, ui } from './tokens';

// VRMS spec 0035 child 0002: the shared pieces of the redesigned Repairs screens, drawn from
// Phone-R8-K6 (rows, rings, pills, section heads, skeletons, empty and error lines).

/** The web's PlateText: plain text, uppercase, semibold, no box. */
export function Plate({ plate, inverse = false, size = type.plate.fontSize }: { plate: string; inverse?: boolean; size?: number }) {
  return (
    <Text style={[type.plate, { fontSize: size, flexShrink: 1 }, inverse && { color: '#ffffff' }]}>
      {plate.toUpperCase()}
    </Text>
  );
}

const PRIORITY_LOOK: Record<string, { bg: string; fg: string }> = {
  CRITICAL: { bg: ui.priorityCriticalBg, fg: ui.priorityCriticalFg },
  HIGH: { bg: ui.priorityHighBg, fg: ui.priorityHighFg },
  MEDIUM: { bg: ui.priorityRoutineBg, fg: ui.priorityRoutineFg },
  LOW: { bg: ui.priorityRoutineBg, fg: ui.priorityRoutineFg },
};

/** The web's PriorityBadge, all four levels: on the ticket header and wherever every level shows. */
export function PriorityBadge({ priority }: { priority: string }) {
  const look = PRIORITY_LOOK[priority] ?? PRIORITY_LOOK.LOW!;
  const label = priorityLabel(priority);
  if (!label) return null;
  return (
    <Text style={[styles.pill, { backgroundColor: look.bg, color: look.fg }]} maxFontSizeMultiplier={1.3} accessibilityLabel={`${label} priority`}>
      {label}
    </Text>
  );
}

/** List rows show only the urgent levels (Critical, High), in the same looks as PriorityBadge. */
export function PriorityTag({ label }: { label: 'Critical' | 'High' | null }) {
  return label ? <PriorityBadge priority={label.toUpperCase()} /> : null;
}

const STATUS_LOOK: Record<StatusGroup, { bg: string; fg: string }> = {
  waiting: { bg: ui.statusWaitingBg, fg: ui.statusWaitingFg },
  working: { bg: ui.statusWorkingBg, fg: ui.statusWorkingFg },
  signOff: { bg: ui.statusSignOffBg, fg: ui.statusSignOffFg },
  finished: { bg: ui.statusFinishedBg, fg: ui.statusFinishedFg },
  stopped: { bg: ui.statusStoppedBg, fg: ui.statusStoppedFg },
};

/** The one status pill: the web StatusBadge's five groups, the status in sentence case. */
export function StatusPill({ status }: { status: string }) {
  const look = STATUS_LOOK[statusGroup(status)];
  return (
    <Text style={[styles.pill, { backgroundColor: look.bg, color: look.fg }]} maxFontSizeMultiplier={1.3}>
      {statusLabel(status)}
    </Text>
  );
}

/** A finished ticket an Admin unlocked: costs can be saved once, which locks it again. */
export function UnlockedBadge() {
  return (
    <Text style={[styles.pill, { backgroundColor: ui.statusWaitingBg, color: ui.statusWaitingFg }]} maxFontSizeMultiplier={1.3} accessibilityLabel="Unlocked by an Admin">
      Unlocked
    </Text>
  );
}

export function DueTag({ pill }: { pill: DuePill | null }) {
  if (!pill) return null;
  const late = pill.tone === 'late';
  return (
    <View style={[styles.due, { backgroundColor: late ? ui.lateBg : ui.soonBg }]}>
      <Text style={[styles.dueText, { color: late ? ui.lateFg : ui.soonFg }]} maxFontSizeMultiplier={1.3}>
        {pill.text}
      </Text>
    </View>
  );
}

/** H3's due chip on the ticket header: a clock and the date, grey, amber when soon, red when late. */
export function DueChip({ chip }: { chip: DueChipValue | null }) {
  if (!chip) return null;
  const colors =
    chip.tone === 'late' ? { bg: ui.lateBg, fg: ui.lateFg } : chip.tone === 'soon' ? { bg: ui.soonBg, fg: ui.soonFg } : { bg: ui.soft, fg: ui.inkSoft };
  return (
    <View style={[styles.dueChip, { backgroundColor: colors.bg }]} accessibilityLabel={chip.text}>
      <Clock size={ICON.md} color={colors.fg} strokeWidth={ICON.stroke} />
      <Text style={[styles.dueChipText, { color: colors.fg }]} maxFontSizeMultiplier={1.3}>
        {chip.text}
      </Text>
    </View>
  );
}

/** The step ring: ticked over total, navy on a light track (gold on the dark bar). */
export function StepRing({ ticked, total, dark = false, size = 44 }: { ticked: number; total: number; dark?: boolean; size?: number }) {
  const r = size / 2 - 2;
  const length = 2 * Math.PI * r;
  const share = total > 0 ? ticked / total : 0;
  return (
    <View style={{ width: size, height: size }} accessible accessibilityLabel={`${ticked} of ${total} steps ticked`}>
      <Svg width={size} height={size} style={{ transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={dark ? 'rgba(255,255,255,0.18)' : ui.ringTrack} strokeWidth={4} />
        {share > 0 ? (
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={dark ? ui.gold : ui.navy}
            strokeWidth={4}
            strokeLinecap="round"
            strokeDasharray={`${length}`}
            strokeDashoffset={length * (1 - share)}
          />
        ) : null}
      </Svg>
      <View style={StyleSheet.absoluteFill}>
        <Text style={[styles.ringText, { color: dark ? '#ffffff' : ticked > 0 ? ui.ink : ui.faint }]} maxFontSizeMultiplier={1.1}>
          {total > 0 ? `${ticked}/${total}` : '–'}
        </Text>
      </View>
    </View>
  );
}

/** A round icon well for rows without a ring (sent back, waiting). */
export function IconWell({ icon: Icon, bg = ui.soft, color = ui.body }: { icon: LucideIcon; bg?: string; color?: string }) {
  return (
    <View style={[styles.well, { backgroundColor: bg }]}>
      <Icon size={ICON.lg} color={color} strokeWidth={ICON.stroke} />
    </View>
  );
}

export function SectionHead({ title, count, note, action }: { title: string; count?: number; note?: string; action?: { label: string; hint: string; onPress: () => void } }) {
  return (
    <View style={styles.sectionHead} accessibilityRole="header">
      <Text style={[type.h2, { flexShrink: 1 }]}>{title}</Text>
      {count !== undefined ? <Text style={type.cap}>{count}</Text> : null}
      {note ? <Text style={[type.cap, { marginLeft: 'auto' }]}>{note}</Text> : null}
      {action ? (
        <Pressable onPress={action.onPress} hitSlop={{ top: 14, bottom: 14, left: 16, right: 16 }} style={{ marginLeft: 'auto' }} accessibilityRole="button" accessibilityLabel={action.hint}>
          <Text style={styles.sectionAction}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Divider({ inset = 74 }: { inset?: number }) {
  return <View style={[styles.divider, { marginLeft: inset }]} />;
}

/** A tappable list row (72 dp, scales a little when pressed). */
export function Row({
  children,
  onPress,
  label,
  style,
}: {
  children: ReactNode;
  onPress?: () => void;
  label: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.row, style, pressed && { backgroundColor: ui.softPress }]}
    >
      {children}
    </Pressable>
  );
}

export function IconButton({ icon: Icon, label, onPress, tone = 'chip', disabled = false }: { icon: LucideIcon; label: string; onPress: () => void; tone?: 'chip' | 'plain'; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      hitSlop={4}
      style={({ pressed }) => [styles.iconButton, tone === 'chip' && { backgroundColor: ui.chip }, pressed && { opacity: 0.7 }, disabled && { opacity: 0.3 }]}
    >
      <Icon size={ICON.lg} color={ui.inkSoft} strokeWidth={ICON.stroke} />
    </Pressable>
  );
}

export function OfflinePill({ label = 'Offline' }: { label?: string }) {
  return (
    <View style={styles.offline} accessibilityRole="text">
      <WifiOff size={ICON.md} color="#ffffff" strokeWidth={ICON.stroke} />
      <Text style={styles.offlineText} maxFontSizeMultiplier={1.3}>
        {label}
      </Text>
    </View>
  );
}

/** AC-11: skeleton rows in the list's own layout, never a lone spinner. */
export function SkeletonRows({ count = 4 }: { count?: number }) {
  const [shimmer] = useState(() => new Animated.Value(0.6));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmer, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(shimmer, { toValue: 0.6, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [shimmer]);
  return (
    <Card style={styles.cardInset}>
      <Animated.View style={{ opacity: shimmer }} accessibilityLabel="Loading" accessible>
        {Array.from({ length: count }, (_, index) => (
          <View key={index}>
            {index > 0 ? <Divider /> : null}
            <View style={styles.skeletonRow}>
              <View style={[styles.sk, { width: 44, height: 44, borderRadius: 22 }]} />
              <View style={{ flex: 1 }}>
                <View style={[styles.sk, { width: 96, height: 14 }]} />
                <View style={[styles.sk, { width: '80%', height: 12, marginTop: 10 }]} />
              </View>
              <View style={[styles.sk, { width: 56, height: 22, borderRadius: 11 }]} />
            </View>
          </View>
        ))}
      </Animated.View>
    </Card>
  );
}

export function EmptyState({ icon: Icon, title, body }: { icon: LucideIcon; title: string; body?: string }) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyWell}>
        <Icon size={28} color={ui.navy} strokeWidth={2} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      {body ? <Text style={styles.emptyBody}>{body}</Text> : null}
    </View>
  );
}

export function ErrorLine({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View style={styles.error}>
      <Text style={styles.errorText}>{message}</Text>
      <Pressable onPress={onRetry} accessibilityRole="button" style={styles.retry}>
        <Text style={styles.retryText}>Retry</Text>
      </Pressable>
    </View>
  );
}

export function UnderlineTabs<T extends string>({
  tabs,
  current,
  onChange,
}: {
  /** `badge`: the count as a navy pill, for work waiting on you. */
  tabs: { key: T; label: string; count?: number | string; badge?: boolean }[];
  current: T;
  onChange: (key: T) => void;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabsBar} contentContainerStyle={styles.tabs} accessibilityRole="tablist">
      {tabs.map((tab) => {
        const on = tab.key === current;
        return (
          <Pressable
            key={tab.key}
            onPress={() => onChange(tab.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={[styles.tab, on && styles.tabOn]}
          >
            <Text style={[styles.tabText, on && styles.tabTextOn]} maxFontSizeMultiplier={1.3}>
              {tab.label}
            </Text>
            {tab.count ? (
              <Text style={tab.badge ? styles.tabBadge : styles.tabCount} maxFontSizeMultiplier={1.3}>
                {tab.count}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** The chief's three parts of the Repairs tab (D4b M1), as one segmented control. */
export function Segments<T extends string>({ tabs, current, onChange }: { tabs: { key: T; label: string; count?: number }[]; current: T; onChange: (key: T) => void }) {
  return (
    <View style={styles.segments} accessibilityRole="tablist">
      {tabs.map((tab) => {
        const on = tab.key === current;
        return (
          <Pressable key={tab.key} onPress={() => onChange(tab.key)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[styles.segment, on && styles.segmentOn]}>
            <Text style={[styles.segmentText, on && { color: ui.navy }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {tab.label}
            </Text>
            {tab.count ? (
              <Text style={styles.tabBadge} maxFontSizeMultiplier={1.2}>
                {tab.count}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * The job's tracker (AC-8, AC-13): done steps navy with a tick, the current one ringed (amber
 * when the job was sent back). Each step draws its own half lines behind its dot, so no line is
 * ever drawn over a neighbour's dot or tick.
 */
export function Tracker({
  steps,
  current,
  notes = {},
  nowLabel,
  warn = false,
}: {
  steps: readonly string[];
  current: number;
  notes?: Record<number, string>;
  /** Replaces the current step's label (H3: "Sent back"). */
  nowLabel?: string;
  /** The current step in amber (sent back). */
  warn?: boolean;
}) {
  const accent = warn ? ui.warnDot : ui.navy;
  return (
    <View style={styles.tracker} accessibilityRole="list">
      {steps.map((label, index) => {
        const done = index < current;
        const now = index === current;
        const shown = now && nowLabel ? nowLabel : label;
        return (
          <View key={label} style={styles.trackerStep} accessibilityLabel={`${shown}${done ? ', done' : now ? ', now' : ''}`}>
            {index > 0 ? (
              <View style={[styles.trackerHalf, styles.trackerHalfLeft]}>
                <View style={[styles.trackerLine, (done || now) && { backgroundColor: ui.navy }]} />
              </View>
            ) : null}
            {index < steps.length - 1 ? (
              <View style={[styles.trackerHalf, styles.trackerHalfRight]}>
                <View style={[styles.trackerLine, done && { backgroundColor: ui.navy }]} />
              </View>
            ) : null}
            <View style={[styles.trackerDot, done && styles.trackerDone, now && { borderColor: accent }]}>
              {done ? <Check size={12} color="#ffffff" strokeWidth={3.4} /> : now ? <View style={[styles.trackerNowDot, { backgroundColor: accent }]} /> : null}
            </View>
            <Text
              style={[styles.trackerLabel, (done || now) && { color: now ? (warn ? ui.soonFg : ui.navy) : ui.mutedStrong }]}
              maxFontSizeMultiplier={1.3}
            >
              {shown}
            </Text>
            {notes[index] ? (
              <Text style={styles.trackerNote} maxFontSizeMultiplier={1.3}>
                {notes[index]}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/**
 * The web's Button variants, 1:1: default (navy), outline (line), ghost (soft), destructive
 * (quiet red text, never a solid red fill) and commit (gold, only on a save bar). The older phone
 * names stay as aliases so screens read either way.
 */
export type ButtonVariant = 'default' | 'outline' | 'ghost' | 'destructive' | 'commit';
type ButtonTone = ButtonVariant | 'gold' | 'navy' | 'soft' | 'line' | 'danger';

const VARIANT_OF: Record<ButtonTone, ButtonVariant> = {
  default: 'default',
  navy: 'default',
  outline: 'outline',
  line: 'outline',
  ghost: 'ghost',
  soft: 'ghost',
  destructive: 'destructive',
  danger: 'destructive',
  commit: 'commit',
  gold: 'commit',
};

export function buttonVariant(tone: ButtonTone): ButtonVariant {
  return VARIANT_OF[tone];
}

export function Button({
  label,
  onPress,
  tone = 'navy',
  disabled = false,
  icon: Icon,
  style,
}: {
  label: string;
  onPress: () => void;
  tone?: ButtonTone;
  disabled?: boolean;
  icon?: LucideIcon;
  style?: StyleProp<ViewStyle>;
}) {
  const variants: Record<ButtonVariant, { bg: string; fg: string; border?: string }> = {
    commit: { bg: ui.gold, fg: ui.navyDeep },
    default: { bg: ui.navy, fg: '#ffffff' },
    ghost: { bg: ui.soft, fg: ui.navy },
    outline: { bg: ui.card, fg: ui.navy, border: ui.trackerIdle },
    destructive: { bg: ui.card, fg: ui.lateFg, border: ui.lateBg },
  };
  const colors = variants[buttonVariant(tone)];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: colors.bg, borderColor: colors.border ?? colors.bg },
        disabled && { opacity: 0.45 },
        pressed && !disabled && { transform: [{ scale: 0.97 }] },
        style,
      ]}
    >
      {Icon ? <Icon size={ICON.md} color={colors.fg} strokeWidth={ICON.stroke} /> : null}
      <Text style={[styles.buttonText, { color: colors.fg }]} maxFontSizeMultiplier={1.3}>
        {label}
      </Text>
    </Pressable>
  );
}

export const styles = StyleSheet.create({
  tracker: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 16, marginBottom: 2 },
  trackerStep: { flex: 1, alignItems: 'center', gap: 6 },
  // Half lines: from the step's edge to 13 dp short of its dot's centre (the dot's 10 dp radius
  // plus a 3 dp gap), drawn before the dot so the dot always sits on top
  trackerHalf: { position: 'absolute', top: 9, height: 2 },
  trackerHalfLeft: { left: 0, right: '50%', paddingRight: 13 },
  trackerHalfRight: { left: '50%', right: 0, paddingLeft: 13 },
  trackerLine: { flex: 1, height: 2, borderRadius: 1, backgroundColor: ui.ringTrack },
  trackerDot: { width: 20, height: 20, borderRadius: 10, backgroundColor: ui.card, borderWidth: 2, borderColor: ui.trackerIdle, alignItems: 'center', justifyContent: 'center' },
  trackerDone: { backgroundColor: ui.navy, borderColor: ui.navy },
  trackerNowDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: ui.navy },
  trackerLabel: { fontSize: 12, fontWeight: '600', color: ui.mutedStrong, textAlign: 'center' },
  trackerNote: { fontFamily: 'monospace', fontSize: 11, fontWeight: '600', color: ui.navy, textAlign: 'center' },
  dueChip: { minHeight: 28, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, flexShrink: 1 },
  dueChipText: { fontSize: 13, fontWeight: '600' },
  button: { minHeight: 52, borderRadius: radius.button, borderWidth: 1.5, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
  buttonText: { fontSize: 16, fontWeight: '700', flexShrink: 1, textAlign: 'center' },
  pill: { fontSize: 12, fontWeight: '600', borderRadius: radius.tag, paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden' },
  due: { minHeight: 26, paddingHorizontal: 9, paddingVertical: 3, borderRadius: radius.pill, justifyContent: 'center' },
  dueText: { fontSize: 13, fontWeight: '700' },
  ringText: { flex: 1, textAlign: 'center', textAlignVertical: 'center', lineHeight: 44, fontFamily: 'monospace', fontSize: 12, fontWeight: '600' },
  well: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  sectionAction: { fontSize: 14, fontWeight: '600', color: ui.navy },
  segments: { flexDirection: 'row', gap: 4, padding: 4, marginHorizontal: 16, marginTop: 6, marginBottom: 4, borderRadius: 16, backgroundColor: ui.chip },
  segment: { flex: 1, minWidth: 0, minHeight: TOUCH, paddingHorizontal: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 12 },
  segmentOn: { backgroundColor: ui.card },
  segmentText: { fontSize: 14, fontWeight: '600', color: ui.body, flexShrink: 1 },
  sectionHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 8, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 8 },
  card: { backgroundColor: ui.card, borderRadius: radius.card, overflow: 'hidden', elevation: 1, shadowColor: ui.navyDeep, shadowOpacity: 0.05, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  cardInset: { marginHorizontal: 16 },
  divider: { height: 1, backgroundColor: ui.hairline },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 12, minHeight: 72, backgroundColor: ui.card },
  iconButton: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, alignItems: 'center', justifyContent: 'center' },
  offline: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 30, paddingHorizontal: 12, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: ui.navyDeep },
  offlineText: { color: '#ffffff', fontSize: 13, fontWeight: '600' },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 14 },
  sk: { backgroundColor: ui.skeleton, borderRadius: 8 },
  empty: { alignItems: 'center', gap: 10, paddingHorizontal: 32, paddingTop: 56, paddingBottom: 24 },
  emptyWell: { width: 64, height: 64, borderRadius: 32, backgroundColor: ui.navyTint, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: ui.ink, marginTop: 6, textAlign: 'center' },
  emptyBody: { fontSize: 14, color: ui.muted, textAlign: 'center', maxWidth: 280 },
  error: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginTop: 12, padding: 14, borderRadius: radius.field, backgroundColor: ui.lateBg },
  errorText: { flex: 1, minWidth: 0, color: ui.lateFg, fontSize: 14 },
  retry: { minHeight: TOUCH, minWidth: TOUCH, paddingHorizontal: 12, justifyContent: 'center' },
  retryText: { color: ui.navy, fontWeight: '700', fontSize: 14 },
  tabsBar: { flexGrow: 0, borderBottomWidth: 1, borderBottomColor: ui.tabLine, backgroundColor: ui.page },
  tabs: { flexDirection: 'row', paddingHorizontal: 20 },
  tab: { minHeight: TOUCH, marginRight: 24, flexDirection: 'row', alignItems: 'center', gap: 6, borderBottomWidth: 3, borderBottomColor: 'transparent' },
  tabOn: { borderBottomColor: ui.navy },
  tabText: { fontSize: 15, fontWeight: '500', color: ui.muted },
  tabTextOn: { color: ui.ink, fontWeight: '700' },
  tabBadge: { minWidth: 20, minHeight: 20, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 2, textAlign: 'center', overflow: 'hidden', backgroundColor: ui.navy, color: '#ffffff', fontSize: 11, fontWeight: '700' },
  tabCount: { fontSize: 12, color: ui.mutedStrong },
});
