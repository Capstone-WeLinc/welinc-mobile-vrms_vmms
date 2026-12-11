import { Search, X } from 'lucide-react-native';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { ICON, TOUCH, ui } from '../ui/tokens';

// R9: one search field for every mechanic picker (a mechanic's transfer suggestion, the chief's
// transfer approval and "Who's on this job", and the transfer request sheet). It searches names
// only (logic/forms searchByName): a picker never shows or matches contact details.

export function MechanicSearch({ query, onQuery, placeholder = 'Search mechanics' }: { query: string; onQuery: (text: string) => void; placeholder?: string }) {
  return (
    <View style={styles.search}>
      <Search size={ICON.md} color={ui.muted} strokeWidth={ICON.stroke} />
      <TextInput
        value={query}
        onChangeText={onQuery}
        placeholder={placeholder}
        placeholderTextColor={ui.faint}
        autoCapitalize="words"
        autoCorrect={false}
        returnKeyType="search"
        style={styles.input}
        accessibilityLabel="Search mechanics by name"
      />
      {query ? (
        <Pressable onPress={() => onQuery('')} style={styles.clear} accessibilityRole="button" accessibilityLabel="Clear search">
          <X size={ICON.md} color={ui.muted} strokeWidth={ICON.stroke} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: TOUCH + 4, borderRadius: 14, backgroundColor: ui.card, borderWidth: 1, borderColor: ui.tabLine, paddingLeft: 14, paddingRight: 4 },
  input: { flex: 1, fontSize: 16, color: ui.ink, paddingVertical: 12 },
  clear: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
});
