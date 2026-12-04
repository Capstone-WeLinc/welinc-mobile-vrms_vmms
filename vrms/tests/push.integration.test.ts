import {
  applyChange,
  bellDisabled,
  bellNote,
  groupPreferences,
  pendingTicketFor,
  isExpoPushToken,
  olderPushesForTicket,
  pushPermissionOf,
  vrmsPushData,
  type NotificationPreference,
  type NotificationPreferences,
} from '../logic/push';

// VRMS spec 0035, AC-17, AC-18 and AC-21: the phone push rules

const pref = (over: Partial<NotificationPreference> = {}): NotificationPreference => ({
  type: 'ticket.assigned',
  label: 'A ticket is assigned to you',
  group: 'Your work',
  bell: true,
  bellLocked: 'none',
  email: true,
  emailDefault: true,
  push: { value: true, default: true },
  customized: false,
  ...over,
});

const view = (types: NotificationPreference[]): NotificationPreferences => ({
  emailAvailable: true,
  pushAvailable: true,
  hasPushDevice: true,
  types,
});

describe('VRMS push data (AC-21)', () => {
  it('reads a VRMS push and ignores every other system', () => {
    expect(vrmsPushData({ system: 'vrms', notificationId: 'n1', ticketId: 't1' })).toEqual({
      notificationId: 'n1',
      ticketId: 't1',
    });
    expect(vrmsPushData({ system: 'vrms', notificationId: 'n1', ticketId: null })).toEqual({
      notificationId: 'n1',
      ticketId: null,
    });
    expect(vrmsPushData({ system: 'vmms', notificationId: 'n1', ticketId: 't1' })).toBeNull();
    expect(vrmsPushData({ system: 'vrms' })).toBeNull();
    expect(vrmsPushData(undefined)).toBeNull();
  });

  it('clears only older VRMS pushes of the same ticket from the shade', () => {
    const shown = [
      { id: 'a', data: { system: 'vrms', notificationId: 'n1', ticketId: 't1' } },
      { id: 'b', data: { system: 'vrms', notificationId: 'n2', ticketId: 't2' } },
      { id: 'c', data: { system: 'vmms', notificationId: 'n3', ticketId: 't1' } },
      { id: 'd', data: { system: 'vrms', notificationId: 'n4', ticketId: 't1' } },
    ];
    expect(olderPushesForTicket(shown, 't1', 'd')).toEqual(['a']);
    expect(olderPushesForTicket(shown, null, 'd')).toEqual([]);
  });
});

describe('push permission and token (AC-18)', () => {
  it('asks while the phone allows it, Android 13 never asked included, and is blocked after', () => {
    expect(pushPermissionOf('granted', true)).toBe('granted');
    expect(pushPermissionOf('undetermined', true)).toBe('ask');
    expect(pushPermissionOf('denied', true)).toBe('ask');
    expect(pushPermissionOf('denied', false)).toBe('blocked');
    expect(pushPermissionOf('undetermined', false)).toBe('blocked');
  });

  it('sends only tokens the backend accepts', () => {
    expect(isExpoPushToken('ExponentPushToken[abc123]')).toBe(true);
    expect(isExpoPushToken('ExpoPushToken[abc123]')).toBe(true);
    expect(isExpoPushToken('fcm-raw-token')).toBe(false);
    expect(isExpoPushToken(`ExpoPushToken[${'x'.repeat(260)}]`)).toBe(false);
  });
});

describe('Profile, Notifications (AC-17)', () => {
  it('groups types in the web order and drops empty groups', () => {
    const groups = groupPreferences([
      pref({ type: 'referral.received', group: 'Other systems' }),
      pref({ type: 'transfer.requested', group: 'Requests' }),
      pref(),
    ]);
    expect(groups.map((g) => g.group)).toEqual(['Your work', 'Requests', 'Other systems']);
  });

  it('locks the Bell like the web', () => {
    expect(bellDisabled({ bellLocked: 'all' })).toBe(true);
    expect(bellNote({ bellLocked: 'all' })).toBe('Always on for your own work');
    expect(bellDisabled({ bellLocked: 'assigned' })).toBe(false);
    expect(bellNote({ bellLocked: 'assigned' })).toBe('Your own tickets always reach the bell');
    expect(bellNote({ bellLocked: 'none' })).toBeNull();
  });

  it('shows a moved Push switch at once and leaves the others alone', () => {
    const next = applyChange(view([pref(), pref({ type: 'ticket.overdue' })]), { type: 'ticket.assigned', push: false });
    expect(next.types[0]).toMatchObject({ push: { value: false, default: true }, bell: true, email: true, customized: true });
    expect(next.types[1]).toMatchObject({ push: { value: true, default: true }, customized: false });
  });

  it('keeps Push when another switch moves', () => {
    const next = applyChange(view([pref({ push: { value: false, default: true } })]), { type: 'ticket.assigned', email: false });
    expect(next.types[0]).toMatchObject({ email: false, push: { value: false, default: true } });
  });
});

describe("build 5, B3: a push tapped while signed out", () => {
  it("opens only for the person it was sent to", () => {
    expect(pendingTicketFor({ ticketId: "t1", ownerId: "juan" }, "juan")).toBe("t1");
    expect(pendingTicketFor({ ticketId: "t1", ownerId: "juan" }, "ramon")).toBeNull();
  });
  it("drops a tap whose owner is unknown, and does nothing with no tap or no one signed in", () => {
    expect(pendingTicketFor({ ticketId: "t1", ownerId: null }, "juan")).toBeNull();
    expect(pendingTicketFor(null, "juan")).toBeNull();
    expect(pendingTicketFor({ ticketId: "t1", ownerId: "juan" }, null)).toBeNull();
  });
});
