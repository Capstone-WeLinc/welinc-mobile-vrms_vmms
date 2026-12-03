import { useEffect, useState } from "react";

import { getMaintenanceSchedules, getVehicles } from "../database/database";

/**
 * Plates of the work orders in VMMS's offline copy, by schedule id: VMMS's notifications and
 * schedules carry no plate of their own. `refreshKey` reloads them after a sync.
 */
export function useWorkOrderPlates(enabled: boolean, refreshKey: unknown): Record<string, string> {
  const [plates, setPlates] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void Promise.all([getMaintenanceSchedules(), getVehicles()])
      .then(([schedules, vehicles]) => {
        if (!active) return;
        const byVehicle = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle.plateNumber]));
        const next: Record<string, string> = {};
        for (const schedule of schedules) {
          const plate = byVehicle.get(schedule.vehicleId);
          if (plate) next[schedule.id] = plate;
        }
        setPlates(next);
      })
      // Rows simply show without a plate
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [enabled, refreshKey]);
  return plates;
}
