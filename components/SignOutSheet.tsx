import { forwardRef } from "react";
import { StyleSheet, Text } from "react-native";

import { Button } from "../vrms/ui/primitives";
import { Sheet, type SheetHandle } from "../vrms/ui/Sheet";
import { ui } from "../vrms/ui/tokens";

type Props = {
  /** Changes still waiting to send: signing out deletes them. */
  unsent: number;
  onSignOut: () => void;
  onCancel: () => void;
};

export const SignOutSheet = forwardRef<SheetHandle, Props>(function SignOutSheet({ unsent, onSignOut, onCancel }, ref) {
  const one = unsent === 1;
  return (
    <Sheet ref={ref} title="Sign out?">
      {unsent > 0 ? (
        <Text style={styles.text}>
          {`${one ? "1 change hasn't" : `${unsent} changes haven't`} been sent. Signing out deletes ${one ? "it" : "them"}.`}
        </Text>
      ) : null}
      <Button label="Sign out" tone="danger" onPress={onSignOut} />
      <Button label="Cancel" tone="soft" onPress={onCancel} />
    </Sheet>
  );
});

const styles = StyleSheet.create({ text: { fontSize: 15, lineHeight: 21, color: ui.body } });
