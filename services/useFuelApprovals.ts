import { useCallback, useEffect, useRef, useState } from "react";

import { getPendingCriticalFuelApprovals } from "./fuelAnomalyApprovalVisibility";
import { getFuelAnomalyApprovals, type FuelAnomalyApproval } from "./NotificationService";

export type FuelApprovals = {
  pending: FuelAnomalyApproval[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
};

/** VMMS's critical fuel anomalies waiting for this chief mechanic. Nothing loads without a chief's id. */
export function useFuelApprovals(chiefId: string | undefined): FuelApprovals {
  const [loaded, setLoaded] = useState<{ chiefId?: string; items: FuelAnomalyApproval[] }>({ items: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    if (!chiefId) {
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    try {
      const items = await getFuelAnomalyApprovals();
      if (id !== request.current) return;
      setLoaded({ chiefId, items });
      setError(null);
    } catch (failure) {
      if (id !== request.current) return;
      setError(failure instanceof Error ? failure.message : "Unable to load fuel approvals.");
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [chiefId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void refresh(); }, [refresh]);

  // Another person's approvals never show, not even while theirs load
  const pending = chiefId && loaded.chiefId === chiefId ? getPendingCriticalFuelApprovals("chiefMechanic", loaded.items) : [];
  return { pending, loading, error, refresh };
}
