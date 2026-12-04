import { useEffect, useState } from 'react';

import { notAppliedRows, waitingCount } from '../repositories/outbox';
import { onOutboxChange } from '../sync/engine';

// VRMS spec 0035 child 0001, AC-3 and AC-10: the Repairs tab's waiting and Not applied counts
export function useQueueCounts(userId: string) {
  const [counts, setCounts] = useState({ waiting: 0, refused: 0, notApplied: 0, firstNotAppliedTicket: null as string | null });
  useEffect(() => {
    let active = true;
    const read = () =>
      void Promise.all([waitingCount(userId), notAppliedRows(userId)])
        .then(([waiting, refused]) => {
          if (active) {
            setCounts({ waiting, refused: refused.length, notApplied: refused.length, firstNotAppliedTicket: refused[0]?.target_id ?? null });
          }
        })
        .catch(() => undefined);
    read();
    const stop = onOutboxChange(read);
    return () => {
      active = false;
      stop();
    };
  }, [userId]);
  return counts;
}
