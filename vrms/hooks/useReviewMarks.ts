import { useCallback, useEffect, useState } from 'react';

import { failureParts, saveIssueReview } from '../api/decisions';
import type { Marks } from '../logic/review';
import { effectiveMarks } from '../logic/review';
import { readMeta, writeMeta } from '../repositories/ticketCache';
import type { IssueMark, TicketDetail } from '../types';
import { haptic } from '../ui/feedback';

// Board D2 V2b: the chief's Looks good / Not fixed per issue. Kept on this phone per send (a new
// Send for verification starts clean, as the server resets its marks then) and saved on the server
// (PUT .../issues/:issueId/review) when online. Until that route is live the phone's copy is all
// there is, so a failed save keeps the mark here quietly; a ticket that moved on is read again.

type Stored = { sentAt: string; marks: Partial<Record<string, IssueMark | null>> };

export function useReviewMarks(ticket: TicketDetail | null, online: boolean, onStale: () => void): { marks: Marks; setMark: (issueId: string, mark: IssueMark | null) => void } {
  const ticketId = ticket?.id ?? '';
  const sentAt = ticket?.statusChangedAt ?? '';
  const [stored, setStored] = useState<Stored>({ sentAt: '', marks: {} });

  useEffect(() => {
    if (!ticketId) return;
    let active = true;
    void readMeta<Stored>(`vrms_review_marks_${ticketId}`)
      .then((saved) => {
        if (active && saved && saved.sentAt === sentAt) setStored(saved);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [sentAt, ticketId]);

  const local = stored.sentAt === sentAt ? stored.marks : {};
  const marks = effectiveMarks(ticket?.issues ?? [], local);

  const updatedAt = ticket?.updatedAt ?? '';
  const setMark = useCallback(
    (issueId: string, mark: IssueMark | null) => {
      if (!ticketId) return;
      const next: Stored = { sentAt, marks: { ...(stored.sentAt === sentAt ? stored.marks : {}), [issueId]: mark } };
      setStored(next);
      void writeMeta(`vrms_review_marks_${ticketId}`, next).catch(() => undefined);
      if (!online) return;
      saveIssueReview(ticketId, issueId, { mark, lastUpdatedAt: updatedAt }).catch((error: unknown) => {
        const { status, code } = failureParts(error);
        if (status === 409 && (code === 'TICKET_NOT_FOR_VERIFICATION' || code === 'STALE_TICKET')) {
          haptic.warning();
          onStale();
        }
      });
    },
    [onStale, online, sentAt, stored, ticketId, updatedAt],
  );

  return { marks, setMark };
}
