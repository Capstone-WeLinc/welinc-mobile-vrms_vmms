import type { WorkOrder } from './workOrderModel';
import { VehicleStatus } from '../database/tables';
import { wasInProgressBeforeOverdue } from './workOrderDashboardFilter';

type QueueWorkOrder = Pick<
  WorkOrder,
  'id' | 'number' | 'plate' | 'status' | 'workOrderProgress'
  | 'vehicleStatus'
>;

const isActiveWorkOrder = (order: QueueWorkOrder) =>
  order.status === 'In Progress' ||
  order.status === 'Done' ||
  order.status === 'For Verification' ||
  (order.status === 'Overdue' &&
    wasInProgressBeforeOverdue(order.workOrderProgress));

export function findActiveWorkOrderBlockers(
  selectedOrder: QueueWorkOrder,
  workOrders: QueueWorkOrder[],
): QueueWorkOrder[] {
  const vehicleKey = selectedOrder.plate.trim().toUpperCase();
  if (!vehicleKey) return [];

  return workOrders.filter(
    (order) =>
      order.id !== selectedOrder.id &&
      order.plate.trim().toUpperCase() === vehicleKey &&
      isActiveWorkOrder(order),
  );
}

export function isStartBlockedByWorkOrderQueue(args: {
  isMechanic: boolean;
  canStart: boolean;
  blockers: QueueWorkOrder[];
}): boolean {
  return args.isMechanic && args.canStart && args.blockers.length > 0;
}

export function isStartBlockedByVehicleRepair(args: {
  isMechanic: boolean;
  canStart: boolean;
  vehicleStatus: VehicleStatus | null | undefined;
}): boolean {
  return (
    args.isMechanic &&
    args.canStart &&
    args.vehicleStatus === VehicleStatus.UNDER_REPAIR
  );
}

export function formatQueueBlockerSummary(
  blockers: QueueWorkOrder[],
): string {
  return blockers
    .slice(0, 2)
    .map((order) => {
      const status =
        order.status === 'Done' || order.status === 'For Verification'
          ? 'awaiting review'
          : 'in progress';
      return `${order.number} (${status})`;
    })
    .join(', ');
}
