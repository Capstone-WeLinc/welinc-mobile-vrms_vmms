import { ChevronRight } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';

import { issueText } from '../logic/issueText';
import { checkedLine, type CheckedRow } from '../logic/team';
import { Card, Divider, Plate, Row } from '../ui/primitives';
import { type, ui } from '../ui/tokens';

/** D4b M1: jobs this chief verified, at the foot of To check and behind its All link. */
export function CheckedRows({ rows, open }: { rows: CheckedRow[]; open: (ticket: { id: string }) => void }) {
  return (
    <Card style={{ marginHorizontal: 16 }}>
      {rows.map((row, index) => (
        <View key={row.id}>
          {index > 0 ? <Divider inset={16} /> : null}
          <Row label={`${row.vehiclePlate}, ${checkedLine(row)}`} onPress={() => open(row)}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Plate plate={row.vehiclePlate} />
              <Text style={styles.line} numberOfLines={1}>
                {issueText(row.issueDescription ?? '') || row.vehicleModel}
              </Text>
              <Text style={[type.cap, { marginTop: 2 }]} numberOfLines={1}>
                {checkedLine(row)}
              </Text>
            </View>
            <ChevronRight size={18} color={ui.faint} />
          </Row>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({ line: { fontSize: 14, color: ui.body, marginTop: 2 } });
