import type { ComponentProps } from "react";

import { useVrmsTodayStub } from "../services/vrmsTodayStub";
import { DashboardScreen } from "./DashboardScreen";

// AC-35: the Dashboard for a person with both systems, with Today's Repairs rows. Rendered only
// inside the VRMS session; swap the stand-in for repairs' useVrmsToday when it ships.
type Props = Omit<ComponentProps<typeof DashboardScreen>, "repairs"> & {
  onOpenTicket: (ticketId: string) => void;
  onOpenToCheck: () => void;
};

export function DashboardWithRepairs({ onOpenTicket, onOpenToCheck, ...props }: Props) {
  const today = useVrmsTodayStub(props.user.id);
  return <DashboardScreen {...props} repairs={{ today, onOpenTicket, onOpenToCheck }} />;
}
