// VRMS spec 0035: the slices of welinc-backend-vrms's answers the phone reads
// (repairs.response.ts). Costs are never read here: the server nulls them for mechanics.

export type RepairStatus =
  | 'OPEN'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'ON_HOLD'
  | 'FOR_VERIFICATION'
  | 'OUTSOURCED'
  | 'PENDING_APPROVAL'
  | 'CLOSED'
  | 'CANCELLED';

export type TicketStep = {
  id: string;
  position: number;
  text: string;
  checkedAt: string | null;
};

export type TicketIssue = {
  id: string;
  description: string;
  categoryName: string | null;
  knowledgeEntry: { id: string } | null;
  steps: TicketStep[];
  resolutionNote: string | null;
  hoursSpent: number | null;
  followedKnownFix: boolean | null;
  resolvedAt: string | null;
};

export type TicketView = {
  id: string;
  repairNumber: string;
  status: RepairStatus | string;
  vehiclePlate: string;
  vehicleModel: string;
  driverName: string | null;
  garageLocation: string;
  priority: string;
  dueAt: string | null;
  issueDescription: string;
  updatedAt: string;
  closedAt: string | null;
  issues: TicketIssue[];
  mechanics: { id: string; name: string }[];
  /** Child 0001, AC-3: this phone's waiting changes for the ticket (from the cache, never the server). */
  pendingCount?: number;
};

export type TicketMove = {
  to: RepairStatus | string;
  label: string;
  kind: string;
  needs: string | null;
  blockedBy: string | null;
};

export type TicketDetail = TicketView & {
  moves: TicketMove[];
  workStartedAt: string | null;
};

export type TicketPage = { data: TicketView[]; total: number };
