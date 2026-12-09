import { useCallback, useEffect, useMemo, useState } from 'react';

import { garageChoices, resolvePick } from '../logic/garagePick';
import { readMeta, writeMeta } from '../repositories/ticketCache';
import type { VrmsPermissions } from '../types';

/**
 * Spec 0046, AC-11: the garage chosen on To check and Team, kept on the phone for the person
 * (`vrms_` keys go with the person on sign out). `garageId` null means all.
 */
export function useGaragePick(permissions: VrmsPermissions | null) {
  const [stored, setStored] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void readMeta<string>('vrms_garage_pick')
      .then((value) => active && setStored(typeof value === 'string' ? value : null))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const choices = useMemo(() => garageChoices(permissions), [permissions]);
  const garageId = resolvePick(stored, choices);
  const pick = useCallback((id: string | null) => {
    setStored(id);
    void writeMeta('vrms_garage_pick', id ?? '').catch(() => undefined);
  }, []);
  // One object per pick: hooks depend on it
  const label = garageId ? (choices?.find((choice) => choice.id === garageId)?.label ?? null) : null;
  const garage = useMemo(() => (garageId && label ? { id: garageId, name: label } : null), [garageId, label]);
  return { choices, garageId, garage, pick };
}
