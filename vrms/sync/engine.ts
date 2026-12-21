import { sessionEpoch } from '../../services/mobileAuthRefresh';
import { vrmsApi } from '../api/client';
import { outboxStore } from '../repositories/outbox';
import type { TicketDetail, TimePauseResponse, TimeStartResponse, TimeSwitched } from '../types';
import { haptic, showToast } from '../ui/feedback';
import { replayPass, type PassResult, type ReplayApi } from './replay';

// VRMS spec 0035 child 0001, AC-4: one send at a time over the whole queue, and a signal the
// screens listen to so counts, markers and the Not applied list follow each change.

type Listener = () => void;
const listeners = new Set<Listener>();

export function onOutboxChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Something changed in the queue (a row written, sent, refused or dismissed). */
export function outboxChanged(): void {
  for (const listener of listeners) listener();
}

// Upload progress per queued photo row, 0 to 1 (index AC-13)
type ProgressListener = (rowFile: string, progress: number) => void;
const progressListeners = new Set<ProgressListener>();

export function onUploadProgress(listener: ProgressListener): () => void {
  progressListeners.add(listener);
  return () => {
    progressListeners.delete(listener);
  };
}

// Android counts the client's timeout against the whole call, so a photo on a weak signal needs far
// longer than the 15 seconds every other request gets, or it starts again from nothing for ever
const PHOTO_UPLOAD_TIMEOUT_MS = 3 * 60_000;

const locallyNotifiedSwitches = new Set<string>();

/** Remember a switch we already toasted locally so the server's reply doesn't toast it twice. */
export function markSwitchNotified(entryId: string): void {
  locallyNotifiedSwitches.add(entryId);
}

export function clearSwitchNotifications(): void {
  locallyNotifiedSwitches.clear();
}

export const liveApi: ReplayApi = {
  async readTicket(ticketId) {
    const { data } = await vrmsApi.get<TicketDetail>(`/vrms/repairs/${ticketId}`);
    return data;
  },
  async move(ticketId, body) {
    const { data } = await vrmsApi.patch<TicketDetail>(`/vrms/repairs/${ticketId}/status`, body);
    return data;
  },
  async tick(ticketId, step) {
    const { data } = await vrmsApi.patch<{ checkedAt: string | null }>(
      `/vrms/repairs/${ticketId}/issues/${step.issueId}/steps/${step.stepId}`,
      { checked: step.checked, ...(step.at ? { at: step.at } : {}) },
    );
    return { checkedAt: data?.checkedAt ?? null };
  },
  async uploadPhoto(ticketId, filePath, photo) {
    const form = new FormData();
    // React Native's FormData takes a file as { uri, name, type }; the same file every try
    form.append('file', { uri: filePath, name: 'photo.jpg', type: 'image/jpeg' } as unknown as Blob);
    form.append('kind', 'PHOTO');
    form.append('group', photo.group);
    form.append('takenAt', photo.takenAt);
    await vrmsApi.post(`/vrms/repairs/${ticketId}/attachments`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: PHOTO_UPLOAD_TIMEOUT_MS,
      onUploadProgress: (event) => {
        if (!event.total) return;
        // 1 only once the server stored it: the bytes arrive before its answer, and a reload then
        // read the old list while the queued tile went, so the photo showed nowhere
        const progress = Math.min(event.loaded / event.total, 0.99);
        for (const listener of progressListeners) listener(filePath, progress);
      },
    });
    for (const listener of progressListeners) listener(filePath, 1);
  },
  // Child 0002, AC-38
  async saveChecklist(ticketId, { issueId, checklistVersion, steps }) {
    const { data } = await vrmsApi.put<TicketDetail>(`/vrms/repairs/${ticketId}/issues/${issueId}/steps`, {
      checklistVersion,
      steps,
    });
    return data;
  },
  async movePhoto(ticketId, { attachmentId, kind }) {
    await vrmsApi.patch(`/vrms/repairs/${ticketId}/attachments/${attachmentId}`, { kind });
  },
  async removePhoto(ticketId, { attachmentId }) {
    await vrmsApi.delete(`/vrms/repairs/${ticketId}/attachments/${attachmentId}`);
  },
  async requestTransfer(ticketId, body) {
    await vrmsApi.post(`/vrms/repairs/${ticketId}/transfer-requests`, body);
  },
  async withdrawTransfer({ requestId }) {
    await vrmsApi.post(`/vrms/transfer-requests/${requestId}/withdraw`);
  },
  async suggest(body) {
    await vrmsApi.post('/vrms/knowledge/suggestions', body);
  },
  async feedback(body) {
    await vrmsApi.post('/vrms/knowledge/feedback', body);
  },
  // Spec 0039
  async startTime(ticketId, body) {
    const { data } = await vrmsApi.post<TimeStartResponse>(`/vrms/repairs/${ticketId}/time/start`, body);
    return data;
  },
  async pauseTime(ticketId, body) {
    const { data } = await vrmsApi.post<TimePauseResponse>(`/vrms/repairs/${ticketId}/time/pause`, body);
    return data;
  },
  // Spec 0049, AC-22
  async startHold(ticketId, body) {
    const { data } = await vrmsApi.post<TicketDetail>(`/vrms/repairs/${ticketId}/holds`, body);
    return data;
  },
  async resumeHold(ticketId, body) {
    const { data } = await vrmsApi.post<TicketDetail>(`/vrms/repairs/${ticketId}/holds/current/resume`, body);
    return data;
  },
  async changeHoldDate(ticketId, body) {
    const { data } = await vrmsApi.patch<TicketDetail>(`/vrms/repairs/${ticketId}/holds/current`, body);
    return data;
  },
  onClockSwitched(switched: TimeSwitched) {
    if (locallyNotifiedSwitches.delete(switched.entryId)) return;
    showToast(switched.plate ? `Paused ${switched.plate}` : 'Paused your other clock');
  },
};

let running: Promise<PassResult> | null = null;
let again = false;

/**
 * AC-4: sends what is due. Only one pass runs; a call during a pass runs one more pass after
 * it, so a change queued meanwhile is not left for the next trigger.
 */
export function syncNow(owner: string): Promise<PassResult> {
  if (running) {
    again = true;
    return running;
  }
  // A ticket answered after sign out is not saved: it would outlive the person on this phone
  const epoch = sessionEpoch();
  const store: typeof outboxStore = {
    ...outboxStore,
    async saveDetail(rowOwner, detail) {
      if (sessionEpoch() === epoch) await outboxStore.saveDetail(rowOwner, detail);
    },
  };
  running = (async () => {
    let total: PassResult = { sent: 0, notApplied: 0, waiting: 0 };
    do {
      again = false;
      const pass = await replayPass(owner, store, liveApi);
      total = {
        sent: total.sent + pass.sent,
        notApplied: total.notApplied + pass.notApplied,
        waiting: pass.waiting,
      };
      if (pass.sent || pass.notApplied) outboxChanged();
    } while (again);
    if (total.notApplied > 0) haptic.warning();
    return total;
  })().finally(() => {
    running = null;
    outboxChanged();
  });
  return running;
}
