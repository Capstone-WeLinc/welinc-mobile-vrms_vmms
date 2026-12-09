import { Check, ChevronDown, MapPin } from 'lucide-react-native';
import { useRef } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { pickLabel, type GarageChoice } from '../logic/garagePick';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { type, ui } from '../ui/tokens';

// Spec 0046, AC-11: a chip under the tabs; a tap opens tap-only rows. Hidden with one garage.

export function GaragePicker({ choices, garageId, onPick }: { choices: GarageChoice[]; garageId: string | null; onPick: (id: string | null) => void }) {
  const sheet = useRef<SheetHandle>(null);
  return (
    <>
      <Pressable
        style={styles.chip}
        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        onPress={() => sheet.current?.open()}
        accessibilityRole="button"
        accessibilityLabel={`Garage: ${pickLabel(choices, garageId)}`}
      >
        <MapPin size={15} color={ui.navy} strokeWidth={2.2} />
        <Text style={styles.text}>
          {pickLabel(choices, garageId)}
        </Text>
        <ChevronDown size={15} color={ui.navy} strokeWidth={2.2} />
      </Pressable>
      <Sheet ref={sheet} snap="55%" title="Garage">
        {choices.map((choice) => {
          const on = choice.id === garageId;
          return (
            <Pressable
              key={choice.id ?? 'all'}
              style={styles.row}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() => {
                onPick(choice.id);
                sheet.current?.close();
              }}
            >
              <Text style={[type.body, { flex: 1, minWidth: 0, fontWeight: on ? '700' : '500' }]}>{choice.label}</Text>
              {on ? <Check size={18} color={ui.navy} strokeWidth={2.6} /> : null}
            </Pressable>
          );
        })}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, marginHorizontal: 16, marginTop: 10, paddingHorizontal: 12, paddingVertical: 6, minHeight: 36, borderRadius: 18, backgroundColor: ui.soft },
  text: { fontSize: 14, fontWeight: '600', color: ui.navy, flexShrink: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 4, paddingVertical: 10 },
});
