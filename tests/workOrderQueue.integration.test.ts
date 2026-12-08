import {
  findActiveWorkOrderBlockers,
  formatQueueBlockerSummary,
  isStartBlockedByVehicleRepair,
  isStartBlockedByWorkOrderQueue,
} from '../screens/workOrderQueue';
import { VehicleStatus } from '../database/tables';
import type { WorkOrder } from '../screens/workOrderModel';

const order = (overrides: Partial<WorkOrder> = {}): WorkOrder => ({
  id: 'queued',
  number: 'WO-200',
  plate: 'ABC 123',
  maintenanceType: 'Brake inspection',
  maintenanceClass: 'PREVENTIVE',
  serviceOdometerReading: null,
  mechanic: 'Mechanic One',
  assignedMechanicId: 'mechanic-1',
  chiefMechanicId: 'chief-1',
  dateCreated: '2026-12-01',
  createdAtTimestamp: 0,
  startDate: '2026-12-05',
  status: 'Due',
  priority: 'MEDIUM',
  partsCost: null,
  laborCost: null,
  totalCost: null,
  summary: '',
  details: [],
  template: '',
  checklistTemplateId: null,
  scheduleDetails: [],
  executionItems: [],
  partDetails: {},
  inspectionItems: [],
  inspectionHistory: [],
  maintenanceRemarks: '',
  chiefMechanic: '',
  inspectorRemarks: '',
  rejectionRemarks: '',
  inspectionResultsPending: 0,
  mechanicSubmitted: false,
  approvalStatus: 'Unverified',
  workOrderProgress: null,
  repairReferral: null,
  ...overrides,
});

describe('VMMS mobile same-truck work-order queue', () => {
  it.each(['In Progress', 'Done', 'For Verification'] as const)(
    'blocks a queued start while the same truck has %s work',
    (status) => {
      const queued = order();
      const blocker = order({
        id: 'active',
        number: 'WO-100',
        status,
      });

      const blockers = findActiveWorkOrderBlockers(queued, [queued, blocker]);

      expect(blockers).toEqual([blocker]);
      expect(isStartBlockedByWorkOrderQueue({
        isMechanic: true,
        canStart: true,
        blockers,
      })).toBe(true);
      expect(formatQueueBlockerSummary(blockers)).toBe(
        `WO-100 (${status === 'Done' || status === 'For Verification' ? 'awaiting review' : 'in progress'})`,
      );
      expect(queued.status).toBe('Due');
      expect(queued.startDate).toBe('2026-12-05');
    },
  );

  it('blocks an overdue active order, but not queued overdue or another truck', () => {
    const queued = order({ status: 'Overdue' });
    const activeOverdue = order({
      id: 'active-overdue',
      number: 'WO-101',
      status: 'Overdue',
      workOrderProgress: JSON.stringify({ overdueFromStatus: 'IN_PROGRESS' }),
    });
    const otherTruck = order({ id: 'other', plate: 'XYZ 900', status: 'In Progress' });
    const queuedOverdue = order({ id: 'queued-overdue', status: 'Overdue' });

    expect(
      findActiveWorkOrderBlockers(queued, [queued, queuedOverdue, otherTruck]),
    ).toEqual([]);
    expect(findActiveWorkOrderBlockers(queued, [queued, activeOverdue])).toEqual([
      activeOverdue,
    ]);
  });

  it('does not block review-only roles or orders that cannot start', () => {
    const blockers = [order({ id: 'active', status: 'In Progress' })];

    expect(isStartBlockedByWorkOrderQueue({
      isMechanic: false,
      canStart: true,
      blockers,
    })).toBe(false);
    expect(isStartBlockedByWorkOrderQueue({
      isMechanic: true,
      canStart: false,
      blockers,
    })).toBe(false);
  });

  it('blocks a mechanic start while the cached vehicle is Under Repair', () => {
    expect(isStartBlockedByVehicleRepair({
      isMechanic: true,
      canStart: true,
      vehicleStatus: VehicleStatus.UNDER_REPAIR,
    })).toBe(true);
    expect(isStartBlockedByVehicleRepair({
      isMechanic: true,
      canStart: true,
      vehicleStatus: VehicleStatus.AVAILABLE,
    })).toBe(false);
    expect(isStartBlockedByVehicleRepair({
      isMechanic: false,
      canStart: true,
      vehicleStatus: VehicleStatus.UNDER_REPAIR,
    })).toBe(false);
  });
});
