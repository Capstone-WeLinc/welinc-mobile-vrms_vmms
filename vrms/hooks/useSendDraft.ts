import { useCallback, useEffect, useRef, useState } from 'react';

import type { SendIssueForm } from '../logic/forms';
import { readMeta, writeMeta } from '../repositories/ticketCache';

// VRMS spec 0035 child 0002, AC-19: what was typed in Send for verification stays on the phone
// per ticket, so back, a swipe, a push or a killed app never loses it. Cleared once it is sent.

type Forms = Record<string, SendIssueForm>;

const save = (ticketId: string, forms: Forms | null) => writeMeta(`vrms_send_draft_${ticketId}`, forms).catch(() => undefined);

export function useSendDraft(ticketId: string) {
  const [forms, setForms] = useState<Forms>({});
  const latest = useRef<Forms>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    void readMeta<Forms>(`vrms_send_draft_${ticketId}`)
      .then((saved) => {
        if (!active || !saved) return;
        latest.current = { ...saved, ...latest.current };
        setForms(latest.current);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      if (timer.current) {
        clearTimeout(timer.current);
        void save(ticketId, latest.current);
      }
    };
  }, [ticketId]);

  const setForm = useCallback(
    (issueId: string, form: SendIssueForm) => {
      latest.current = { ...latest.current, [issueId]: form };
      setForms(latest.current);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        void save(ticketId, latest.current);
      }, 300);
    },
    [ticketId],
  );

  const clear = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    latest.current = {};
    await save(ticketId, null);
  }, [ticketId]);

  return { forms, setForm, clear };
}
