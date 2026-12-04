import { getDatabase } from "../database/database";
import { MaintenanceRepository } from "../repositories/MaintenanceRepository";
import { canOpenWorkOrder } from "./workOrderReview";

type AccessRole = "mechanic" | "chiefMechanic";
type Owners = { id: string; assignedMechanicId: string | null; chiefMechanicId: string | null };

/** The saved work orders, owners only (no checklists or vehicles): enough to know what opens. */
async function savedOwners(): Promise<Owners[]> {
  const repo = new MaintenanceRepository(await getDatabase());
  return repo.getMaintenanceSchedules();
}

/**
 * Row 76 (build 5, S9): VMMS sends an overdue escalation to every chief mechanic, but a chief's
 * phone only holds the work orders they are chief of. A notification opens its work order only
 * when it is saved here for this person; a miss syncs once (it may be newly assigned) and asks again.
 */
export async function canOpenFromNotification(
  workOrderId: string,
  accessRole: AccessRole,
  userId: string,
  sync: (() => Promise<unknown>) | undefined,
  load: () => Promise<Owners[]> = savedOwners,
): Promise<boolean> {
  const opens = async () =>
    (await load()).some((order) => order.id === workOrderId && canOpenWorkOrder(order, accessRole, userId));
  if (await opens()) return true;
  if (!sync) return false;
  try {
    await sync();
  } catch {
    // Offline or the sync failed: what is saved decides
  }
  return opens();
}

/** Why a notification's work order does not open, in the person's own terms. */
export function notOpenableMessage(accessRole: AccessRole): { title: string; description: string } {
  return accessRole === "chiefMechanic"
    ? { title: "Not one of your work orders", description: "Another chief mechanic looks after it, so it doesn't open on your phone." }
    : { title: "Not one of your work orders", description: "It isn't assigned to you, so it doesn't open on your phone." };
}
