import { useCallback, useRef, useState } from 'react';

import { vrmsApi } from '../api/client';
import type { CheckedRow } from '../logic/team';
import { readMeta, writeMeta } from '../repositories/ticketCache';

type Page = { data: CheckedRow[]; total: number };
const LIMIT = 20;

/** D4b M1: the jobs this chief verified, newest first. The first page stays on the phone. */
export function useCheckedByYou(userId: string) {
  const [page, setPage] = useState<Page>({ data: [], total: 0 });
  const [loadingMore, setLoadingMore] = useState(false);
  const next = useRef(2);
  const busy = useRef(false);

  const fetchPage = useCallback(
    async (number: number) => (await vrmsApi.get<Page>('/vrms/repairs/history', { params: { verifiedBy: userId, status: 'CLOSED', page: number, limit: LIMIT } })).data,
    [userId],
  );

  const refresh = useCallback(async () => {
    const cached = await readMeta<Page>('vrms_checked_by_you').catch(() => null);
    if (cached) setPage((current) => (current.data.length > 0 ? current : cached));
    try {
      const { data, total } = await fetchPage(1);
      next.current = 2;
      setPage({ data, total });
      await writeMeta('vrms_checked_by_you', { data, total }).catch(() => undefined);
    } catch {
      // The kept copy stays; To check's own caption says when the phone is offline
    }
  }, [fetchPage]);

  const loadMore = async () => {
    if (busy.current || page.data.length >= page.total) return;
    busy.current = true;
    setLoadingMore(true);
    try {
      const { data, total } = await fetchPage(next.current);
      next.current += 1;
      setPage((current) => ({ data: [...current.data, ...data.filter((row) => !current.data.some((one) => one.id === row.id))], total }));
    } catch {
      // Scrolling again retries
    } finally {
      busy.current = false;
      setLoadingMore(false);
    }
  };

  return { rows: page.data, total: page.total, loadingMore, refresh, loadMore };
}
