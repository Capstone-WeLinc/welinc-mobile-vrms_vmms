import { createContext, useContext } from "react";

import type { AuthenticatedUser, MobileAccessRole } from "../services/AuthService";
import type { SyncService } from "../services/SyncService";

// VRMS spec 0035 child 0002, row 76: the work order is its own stack screen (Maintenance and
// Dashboard stacks), so it reads the signed in person and the sync service from here instead of
// from props. App.tsx provides it around the navigator.

export type WorkOrderDeps = {
  accessRole: MobileAccessRole;
  user: AuthenticatedUser;
  syncService?: SyncService;
};

const WorkOrderDepsContext = createContext<WorkOrderDeps | null>(null);
export const WorkOrderDepsProvider = WorkOrderDepsContext.Provider;

export function useWorkOrderDeps(): WorkOrderDeps {
  const value = useContext(WorkOrderDepsContext);
  if (!value) throw new Error("The work order screen renders inside WorkOrderDepsProvider.");
  return value;
}

/** The route the list pushes: registered by name in the Maintenance and Dashboard stacks. */
export const WORK_ORDER_ROUTE = "WorkOrder" as const;
export type WorkOrderRouteParams = {
  workOrderId: string;
  /** The back row's label: where the work order was opened from (Maintenance when left out). */
  from?: string;
};

