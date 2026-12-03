import { Check } from 'lucide-react-native';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { ui } from '../../ui/tokens';

// VRMS spec 0035 child 0002: the pieces the ticket, the send flow and the chief's review share.

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

/** A square photo with the time it was taken (or a word such as "Waiting") on it. */
export function PhotoTile({ uri, at, note, size, dim = false, label, onPress }: { uri: string; at?: string | null; note?: string | null; size: number; dim?: boolean; label: string; onPress?: () => void }) {
  const pill = note ?? (at ? clock(at) : null);
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole="imagebutton" accessibilityLabel={pill ? `${label}, ${pill}` : label}>
      <Image source={{ uri }} style={[styles.photo, { width: size, height: size }, dim && { opacity: 0.6 }]} />
      {pill ? (
        <Text style={styles.photoPill} maxFontSizeMultiplier={1.1}>
          {pill}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** The green "What fixed it" box. */
export function FixedBox({ label = 'What fixed it', text }: { label?: string; text: string | null }) {
  return (
    <View style={styles.fixed}>
      <View style={styles.fixedHead}>
        <Check size={14} color={ui.ok} strokeWidth={2.8} />
        <Text style={styles.fixedLabel}>{label}</Text>
      </View>
      {text ? <Text style={styles.fixedText}>{text}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  photo: { borderRadius: 14, backgroundColor: ui.chip },
  photoPill: { position: 'absolute', left: 6, bottom: 6, fontSize: 11, fontWeight: '600', color: '#ffffff', backgroundColor: 'rgba(15,20,69,0.6)', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999, overflow: 'hidden' },
  fixed: { padding: 12, borderRadius: 12, backgroundColor: '#f0fdf4' },
  fixedHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  fixedLabel: { fontSize: 12, fontWeight: '600', color: ui.ok },
  fixedText: { fontSize: 15, lineHeight: 21, color: '#14532d', marginTop: 4 },
});
