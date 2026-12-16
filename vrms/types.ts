// VRMS spec 0035: the slices of welinc-backend-vrms's answers the phone reads
// (repairs.response.ts, transfer-requests.dto.ts, knowledge-entries.service.ts). Costs are
// never read on a mechanic's screens: the server nulls them for mechanics.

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
  checkedByEmail?: string | null;
  checkedByUserId?: string | null;
  checkedByMe?: boolean;
  /** `TEMPLATE` (from the known fix) or `ADDED` (child 0002, AC-22 and AC-23). */
  origin?: string;
  editedAt?: string | null;
};

/** The issue's linked known fix, as the ticket carries it (the Safety strip, AC-14). */
export type TicketKnowledgeEntry = {
  id: string;
  name?: string;
  status?: string;
  safetyNotes?: string | null;
  parts?: string[];
  typicalHours?: number | null;
  estimatedHours?: number | null;
};

/** Child 0002, AC-37: present once the server's row facts ship; null without `knowledge.suggest`. */
export type KnowledgeHint = { recurringCount: number; recurring: boolean; suggestionOpen: boolean };

export type TicketIssue = {
  id: string;
  description: string;
  categoryId?: string | null;
  categoryName: string | null;
  knowledgeEntry: TicketKnowledgeEntry | null;
  checklistVersion?: number;
  steps: TicketStep[];
  resolutionNote: string | null;
  hoursSpent: number | null;
  followedKnownFix: boolean | null;
  resolvedAt: string | null;
  knowledgeHint?: KnowledgeHint | null;
  /** The chief's check of this issue (child 0002, AC-42): absent until the server sends it. */
  review?: IssueReview | null;
};

export type IssueMark = 'GOOD' | 'NOT_FIXED';
export type IssueReview = { mark: IssueMark; note: string | null; by: { id: string; name: string } | null; at: string };

/** The ticket's abilities for the caller (`can`); the phone decides buttons from these, never a role. */
export type TicketAbilities = {
  work: boolean;
  verify: boolean;
  editCosts: boolean;
  assign: boolean;
  editChecklist: boolean;
} & Record<string, boolean>;

export type TicketView = {
  id: string;
  repairNumber: string;
  status: RepairStatus | string;
  vehiclePlate: string;
  vehicleModel: string;
  vehicleId?: string;
  driverName: string | null;
  garageLocation: string;
  odometerReading?: number;
  priority: string;
  dueAt: string | null;
  dueAtSource?: string | null;
  dueSoonAt?: string | null;
  issueDescription: string;
  createdAt?: string;
  updatedAt: string;
  statusChangedAt?: string;
  closedAt: string | null;
  issues: TicketIssue[];
  mechanics: { id: string; name: string; homeGarage?: { id: string; name: string } | null }[];
  /** Spec 0046: the ticket's garage; older answers carry only `garageLocation`. */
  garage?: { id: string; name: string } | null;
  transferPending?: boolean;
  can?: TicketAbilities;
  /** Child 0002, AC-36 (server task 5): absent until it ships, so the phone hides what it feeds. */
  sendBackCount?: number;
  afterPhotoCount?: number | null;
  afterPhotoThumbUrl?: string | null;
  /** Child 0001, AC-3: this phone's waiting changes for the ticket (from the cache, never the server). */
  pendingCount?: number;
  /** Spec 0049: the open hold (short on list rows, in full on the detail); absent from older servers. */
  hold?: HoldShort | HoldDetail | null;
  /** A finished ticket the Admin unlocked: details, issues, mechanics, time and costs can be corrected; saving costs (or locking on the web) locks it again. */
  isUnlocked?: boolean;
};

/** Spec 0049: hold decisions (AC-6, AC-9). */
export type HoldDecision = 'PENDING' | 'CONFIRMED' | 'REJECTED';

/** Spec 0049, AC-20: a list row's open hold. */
export type HoldShort = {
  reasonName: string;
  startedAt: string;
  expectedAt: string;
  decision: HoldDecision | string;
  late: boolean;
};

export type HoldPart = { id: string; name: string; quantity: number; supplier: string | null };

/** Spec 0049: the single ticket answer's open hold, with what the caller may do. */
export type HoldDetail = HoldShort & {
  id: string;
  reasonCode: string | null;
  note: string | null;
  requestedByName: string;
  parts: HoldPart[];
  canConfirm: boolean;
  canResume: boolean;
  canChangeDate: boolean;
};

/** Spec 0049, AC-9: an ended hold nobody decided, shown to approvers. */
export type HoldToDecide = { id: string; reasonName: string; startedAt: string; endedAt: string | null; requestedByName: string };

export type TicketMove = {
  to: RepairStatus | string;
  label: string;
  kind: string;
  needs: string | null;
  blockedBy: string | null;
};

export type TransferPersonRef = { id: string; name: string };

/** The waiting request on a ticket (spec 0034, AC-4). */
export type TransferRequestView = {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN' | string;
  requester: TransferPersonRef;
  requestedByUserId: string;
  reason: { id: string; name: string };
  note: string | null;
  suggestedMechanic: TransferPersonRef | null;
  createdAt: string;
  canDecide: boolean;
  canWithdraw: boolean;
};

export type TimeSource = 'PHONE' | 'WEB' | 'SYSTEM' | 'CHIEF' | string;
export type TimeEndReason =
  | 'PAUSE'
  | 'SWITCH'
  | 'STATUS'
  | 'UNASSIGNED'
  | 'DEACTIVATED'
  | 'SHIFT_END'
  | 'OVERTIME_CAP'
  | 'CORRECTED'
  | string;

export type TimeEntryMarks = {
  web: boolean;
  offline: boolean;
  adjusted: boolean;
  backdated: boolean;
  autoStoppedAt: string | null;
  corrected: Record<string, unknown> | null;
  removed: Record<string, unknown> | null;
};

export type TimeLogEntry = {
  id: string;
  mechanicId: string;
  mechanicName: string;
  startedAt: string;
  endedAt: string | null;
  seconds: number;
  startSource: TimeSource;
  endSource: TimeSource | null;
  endReason: TimeEndReason | null;
  marks: TimeEntryMarks;
};

export type TimeLogPersonTotal = {
  mechanicId: string;
  name: string;
  isMe: boolean;
  seconds: number;
  running: boolean;
  runningSince: string | null;
  lastEndedAt: string | null;
};

export type TimeLogRules = {
  shiftStartMinutes: number;
  shiftEndMinutes: number;
  backdateMaxMinutes: number;
  overtimeMaxHours?: number;
};

export type TicketTimeLog = {
  asOf: string;
  entries: TimeLogEntry[];
  totals: {
    allSeconds: number;
    perPerson: TimeLogPersonTotal[];
  };
  mineSeconds: number;
  myRunningEntryId: string | null;
  suggestedHours?: { issueId: string; hours: number }[];
  can: { clock: boolean; manage: boolean };
  rules: TimeLogRules;
};

export type TimeTrimRange = { from: string; to: string };
export type TimeSwitched = { entryId: string; ticketId: string; plate: string | null };

export type TimeStartResponse = {
  entry: TimeLogEntry | null;
  alreadyRunning: boolean;
  switched: TimeSwitched | null;
  adjusted: boolean;
  trimmed: TimeTrimRange[];
};

export type TimePauseResponse = {
  entry: TimeLogEntry | null;
  deleted: boolean;
  adjusted: boolean;
  trimmed: TimeTrimRange[];
};

export type TimeMeTodayResponse = {
  seconds: number;
  running: { entryId: string; ticketId: string; plate: string; startedAt: string } | null;
};

export type VerifyFlag =
  | 'STEPS_NOT_TICKED'
  | 'NO_FIX_NOTE'
  | 'NO_AFTER_PHOTO'
  | 'OVER_USUAL'
  | 'UNDER_USUAL'
  | 'TYPED_MORE'
  | 'TYPED_LESS'
  | 'NO_TIME_LOGGED'
  | string;

export type VerifyIssueChecks = {
  issueId: string;
  flags: VerifyFlag[];
  stepsTotal: number;
  stepsUnticked: number;
  firstUntickedStep: string | null;
  hasFixNote: boolean;
  loggedHours: number | null;
  usualHours: number | null;
  enteredHours: number | null;
};

export type VerifyChecks = {
  count: number;
  flags: VerifyFlag[];
  afterPhotoCount: number;
  issues: VerifyIssueChecks[];
};

export type TicketDetail = TicketView & {
  moves: TicketMove[];
  workStartedAt: string | null;
  lastRejection?: { remarks: string; byName: string; at: string } | null;
  truckInVmms?: boolean;
  transferRequest?: TransferRequestView | null;
  canRequestTransfer?: boolean;
  /** Present on a detail read by a cost editor; the phone's close sheet reads it (AC-28). */
  partsCost?: number | null;
  laborCost?: number | null;
  /** QA (chief costs), present for a cost reader as on the web: lump sum or itemized parts. */
  isLumpSum?: boolean;
  repairParts?: TicketPart[];
  /** Spec 0039: absent on tickets cached before this update or from an older server. */
  timeLog?: TicketTimeLog;
  /** Spec 0039, AC-25: computed on the server for the chief's review panel. */
  verifyChecks?: VerifyChecks;
  /** Spec 0049, AC-9: an ended hold still to decide (approvers only). */
  holdToDecide?: HoldToDecide | null;
  /** Spec 0038, 0002 AC-22: the open outside shop job (single ticket answers only). */
  outsourceJob?: OutsourceJob | null;
  /** Spec 0029 (child 0003), AC-18: BMS's waiting requests to hurry the repair, one per Job Order. */
  expediteRequests?: ExpediteRequest[];
  /** Returned by PATCH /vrms/repairs/:id/status when moving into In progress paused another truck. */
  clockSwitched?: TimeSwitched | null;
};

export type ApprovalRule = 'THRESHOLD' | 'OVER_AUTHORIZED' | 'BOTH';

/** Spec 0038: the slice of an outside shop job the phone reads. Money is null unless `moneyVisible`. */
export type OutsourceJob = {
  id: string;
  jobOrderNumber: string;
  state: 'AT_SHOP' | 'AWAITING_APPROVAL' | 'CLOSED' | 'PULLED_BACK' | 'CANCELLED' | string;
  shopName: string;
  workRequested: string;
  sentAt: string;
  expectedAt: string;
  moneyVisible: boolean;
  authorizedAmount: number | null;
  finalCost: number | null;
  /** 0004 AC-42: the caller holds the approval key and the job waits (the server still refuses the closer). */
  canApprove: boolean;
  noOtherApprover?: boolean;
  returnedAt: string | null;
  inspectionNote: string | null;
  closedByUserId: string | null;
  closedByName: string | null;
  approvalRule: ApprovalRule | null;
};

/** Spec 0029 (child 0003), AC-18: a BMS request to hurry the repair for one Job Order. */
export type ExpediteRequest = {
  id: string;
  jobOrderNumber: string;
  reason: string;
  /** YYYY-MM-DD, or null when BMS gave no date. */
  neededBy: string | null;
  receivedAt: string;
};

export type TicketPart = { id: string; description: string; unitCost: number; quantity: number; subtotal: number; knowledgeEntryPartId?: string | null };

export type TicketPage = { data: TicketView[]; total: number };

/** One waiting request in the chief's queue (spec 0034, AC-13). */
export type TransferQueueItem = {
  id: string;
  repairTicketId: string;
  repairNumber: string;
  vehiclePlate: string;
  ticketStatus: string;
  requesterName: string;
  reason: string;
  note: string | null;
  createdAt: string;
};

export type TransferQueue = { items: TransferQueueItem[]; waitingCount: number };

/**
 * `GET /vrms/knowledge/entries/:id` (spec 0044 AC-46), cached with the ticket (AC-47). The 0044
 * fields are optional: a copy saved before cache version 4 lacks them until it is fetched again.
 */
export type KnowledgeEntryDetail = {
  id: string;
  name: string;
  status: string;
  symptoms: string | null;
  safetyNotes: string | null;
  estimatedHours: number | null;
  steps: { position: number; text: string }[];
  parts: { position: number; name: string; quantity?: number; partNumber?: string | null }[];
  stats: { seenCount: number; typicalHours: number | null; lastSeenAt?: string | null };
  repeatVehicles: { plate: string; count: number }[];
  version?: number | null;
  category?: { id: string; name: string } | null;
  component?: { id: string; name: string } | null;
  appliesTo?: {
    truckModels: { label: string }[];
    trucks: { vehicleId: string; plate: string; model: string; retired: boolean }[];
  };
  headline?: { uses?: number; lastUsedAt?: string | null; label?: string };
  openUnsafe?: { flaggedAt: string; note: string | null } | null;
};

/** One row of `GET /vrms/knowledge/search` and `/entries` (spec 0044 AC-45). */
export type KnownFixRow = {
  id: string;
  name: string;
  category: { id: string; name: string };
  component: { id: string; name: string } | null;
  /** Closed repairs in the last 12 months that used the fix (spec 0051 AC-7); older servers leave it out. */
  uses?: number | null;
};

export type KnownFixSystem = { id: string; name: string };

/** `GET /vrms/permissions/me` (spec 0011 AC-16, spec 0027): read at sign in and on foreground. */
export type VrmsPermissions = {
  keys: string[];
  version: number | string;
  modules: Record<string, boolean>;
  inRoster: boolean;
  /** Spec 0046: the garages the caller works in; absent on an older server. */
  garages?: { all: boolean; items: { id: string; name: string }[] };
};
