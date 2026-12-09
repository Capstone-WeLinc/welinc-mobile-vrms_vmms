import type { VrmsPermissions } from '../types';

// VRMS spec 0046 (AC-11, AC-15, AC-27): the garage picker on To check and Team, the assign order
// and the "from Pulilan" label. The choices come from `me.garages`, never from a role.

export type GarageRef = { id: string; name: string };
export type GarageChoice = { id: string | null; label: string };

/** Null when there is nothing to pick: one garage, none, or an older server without `garages`. */
export function garageChoices(permissions: Pick<VrmsPermissions, 'garages'> | null): GarageChoice[] | null {
  const garages = permissions?.garages;
  if (!garages || garages.items.length < 2) return null;
  return [{ id: null, label: garages.all ? 'All garages' : 'All my garages' }, ...garages.items.map((item) => ({ id: item.id, label: item.name }))];
}

/** A remembered garage the person no longer has falls back to the default (all). */
export function resolvePick(stored: string | null, choices: GarageChoice[] | null): string | null {
  if (!choices || !stored) return null;
  return choices.some((choice) => choice.id === stored) ? stored : null;
}

export function pickLabel(choices: GarageChoice[], pick: string | null): string {
  return (choices.find((choice) => choice.id === pick) ?? choices[0]!).label;
}

/** The ticket's garage: its id when the server sends one, else its name. */
export type TicketGarage = { id?: string | null; name?: string | null };

export function sameGarage(home: GarageRef | null | undefined, ticket: TicketGarage | null | undefined): boolean {
  if (!home || !ticket) return true;
  if (ticket.id) return home.id === ticket.id;
  if (ticket.name) return home.name.trim().toLowerCase() === ticket.name.trim().toLowerCase();
  return true;
}

/** "from Pulilan": only when the person's home garage differs from the ticket's. */
export function fromLabel(home: GarageRef | null | undefined, ticket: TicketGarage | null | undefined): string | null {
  return home && !sameGarage(home, ticket) ? `from ${home.name}` : null;
}

/** Mechanics' own names with the label, "Juan dela Cruz, from Pulilan". */
export function mechanicWithOrigin(mechanic: { name: string; homeGarage?: GarageRef | null }, ticket: TicketGarage | null | undefined): string {
  const from = fromLabel(mechanic.homeGarage, ticket);
  return from ? `${mechanic.name}, ${from}` : mechanic.name;
}

/** AC-15: the ticket's garage first, then the others; the rest of the order is kept. */
export function garageFirst<T extends { garage?: GarageRef | null }>(rows: T[], ticket: TicketGarage | null | undefined): T[] {
  const here = (row: T) => (row.garage && sameGarage(row.garage, ticket) ? 0 : 1);
  return rows.map((row, index) => ({ row, index })).sort((a, b) => here(a.row) - here(b.row) || a.index - b.index).map((one) => one.row);
}

/** AC-5: a 403 `OTHER_GARAGE` answer, with the garage's name when the server gave one. */
export function otherGarageOf(failure: unknown): { garage: string } | null {
  const response = (failure as { response?: { status?: number; data?: { code?: string; garage?: string | { name?: string } | null } } }).response;
  if (response?.status !== 403 || response.data?.code !== 'OTHER_GARAGE') return null;
  const garage = response.data.garage;
  const name = typeof garage === 'string' ? garage : garage?.name;
  return { garage: name?.trim() || 'another garage' };
}

/** Offline: the cached all-garages list narrowed to the pick, by `garage.id` else `garageLocation`. */
export function ticketsInGarage<T extends { garage?: GarageRef | null; garageLocation?: string | null }>(rows: T[], pick: GarageRef | null): T[] {
  if (!pick) return rows;
  return rows.filter((row) => (row.garage ? row.garage.id === pick.id : sameGarage(pick, { name: row.garageLocation })));
}

/** Offline Team: people whose home garage is the pick or unset, plus anyone on a shown ticket. */
export function rosterInGarage<R extends { mechanicId: string; garage?: GarageRef | null }>(roster: R[], shown: { mechanics: { id: string }[] }[], pick: GarageRef | null): R[] {
  if (!pick) return roster;
  const onShown = new Set(shown.flatMap((ticket) => ticket.mechanics.map((one) => one.id)));
  return roster.filter((row) => !row.garage || row.garage.id === pick.id || onShown.has(row.mechanicId));
}
