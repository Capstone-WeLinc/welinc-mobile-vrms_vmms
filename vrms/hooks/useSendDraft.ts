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
        void save(ticketId, Object.keys(latest.current).length > 0 ? latest.current : null);
      }
    };
  }, [ticketId]);

  /**
   * Keeps an issue's form; `atStart` drops it instead, so changing a value and changing it back
   * leaves no draft. Returns whether anything is left to keep.
   */
  const setForm = useCallback(
    (issueId: string, form: SendIssueForm, atStart = false): boolean => {
      const { [issueId]: _dropped, ...rest } = latest.current;
      latest.current = atStart ? rest : { ...rest, [issueId]: form };
      setForms(latest.current);
      const left = Object.keys(latest.current).length > 0;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        void save(ticketId, left ? latest.current : null);
      }, 300);
      return left;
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
