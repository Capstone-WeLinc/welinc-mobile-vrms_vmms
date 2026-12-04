import { forwardRef } from "react";
import { LogOut } from "lucide-react-native";

import type { SheetHandle } from "../vrms/ui/Sheet";
import { ConfirmSheet } from "./ConfirmSheet";

type Props = {
  /** Changes still waiting to send: signing out deletes them. */
  unsent: number;
  onSignOut: () => void;
  onCancel: () => void;
};

export const SignOutSheet = forwardRef<SheetHandle, Props>(function SignOutSheet({ unsent, onSignOut, onCancel }, ref) {
  const one = unsent === 1;
  return (
    <ConfirmSheet
      ref={ref}
      icon={LogOut}
      tone="danger"
      title="Sign out?"
      body={
        unsent > 0
          ? `${one ? "1 change hasn't" : `${unsent} changes haven't`} been sent. Signing out deletes ${one ? "it" : "them"}.`
          : "You'll need your email and password to sign in again."
      }
      confirmLabel="Sign out"
      onConfirm={onSignOut}
      onCancel={onCancel}
    />
  );
});
