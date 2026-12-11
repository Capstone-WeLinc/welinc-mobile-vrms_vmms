/** A due date on the phone: "Due Dec 3, 14:00", or null. */
export function dueLabel(dueAt: string | null): string | null {
  if (!dueAt) return null;
  const date = new Date(dueAt);
  if (Number.isNaN(date.getTime())) return null;
  return `Due ${formatDay(date)}, ${formatClock(date)}`;
}

/** "5 min ago", "3 h ago", else the day ("Dec 2"). */
export function ago(at: string, now: Date = new Date()): string {
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(at).getTime()) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : formatDay(at);
}

/** "Juan dela Cruz" is "JC". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1]![0] : '')).toUpperCase();
}

export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

// Web parity (design.md): "Nov 30, 2026", "Nov 30", "10:25"; money ₱ with 2 decimals. Built by
// hand so every phone shows the same text whatever its locale data. Never a raw ISO string.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function asDate(at: string | Date): Date | null {
  const date = typeof at === 'string' ? new Date(at) : at;
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "Nov 30"; with `year`, "Nov 30, 2026". Empty for a bad value. */
export function formatDay(at: string | Date, year = false): string {
  const date = asDate(at);
  if (!date) return '';
  const day = `${MONTHS[date.getMonth()]} ${date.getDate()}`;
  return year ? `${day}, ${date.getFullYear()}` : day;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** "Mon"; with `long`, "Monday". */
export function formatWeekday(at: string | Date, long = false): string {
  const date = asDate(at);
  if (!date) return '';
  const name = WEEKDAYS[date.getDay()]!;
  return long ? name : name.slice(0, 3);
}

/** "10:25", 24 hour. */
export function formatClock(at: string | Date): string {
  const date = asDate(at);
  if (!date) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** "Nov 30, 10:25" this year, "Nov 30, 2025, 10:25" before. */
export function formatDayTime(at: string | Date, now: Date = new Date()): string {
  const date = asDate(at);
  if (!date) return '';
  return `${formatDay(date, date.getFullYear() !== now.getFullYear())}, ${formatClock(date)}`;
}

/** A calendar value ("2026-12-01") as "Dec 1": read as a day, so no time zone moves it. */
export function formatCalendarDay(value: string | null | undefined): string | null {
  const match = value ? /^(\d{4})-(\d{2})-(\d{2})/.exec(value) : null;
  if (!match) return null;
  return `${MONTHS[Number(match[2]) - 1]} ${Number(match[3])}`;
}

/** "₱1,500.00"; a negative amount keeps its sign in front ("-₱20.00"). */
export function formatPeso(amount: number): string {
  const [whole, cents] = Math.abs(amount).toFixed(2).split('.');
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${amount < 0 ? '-' : ''}₱${grouped}.${cents}`;
}
