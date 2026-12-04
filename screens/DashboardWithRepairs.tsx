import type { ComponentProps } from "react";

import { useVrmsToday } from "../vrms/screens";
import { DashboardScreen } from "./DashboardScreen";

// AC-35: the Dashboard for a person with both systems, with Today's Repairs rows (and the chief's
// "to check" summary) from repairs' useVrmsToday.
type Props = Omit<ComponentProps<typeof DashboardScreen>, "repairs"> & {
  onOpenTicket: (ticketId: string) => void;
  onOpenToCheck: () => void;
};

export function DashboardWithRepairs({ onOpenTicket, onOpenToCheck, ...props }: Props) {
  const today = useVrmsToday(props.user.id, true);
  return <DashboardScreen {...props} repairs={{ today, onOpenTicket, onOpenToCheck }} />;
}
