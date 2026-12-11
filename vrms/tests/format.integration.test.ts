import { formatCalendarDay, formatClock, formatDay, formatDayTime, formatPeso } from "../logic/format";

const at = new Date(2026, 10, 30, 10, 25);

test("dates read like the web: Nov 30, Nov 30, 2026, 10:25", () => {
  expect(formatDay(at)).toBe("Nov 30");
  expect(formatDay(at, true)).toBe("Nov 30, 2026");
  expect(formatClock(at)).toBe("10:25");
  expect(formatDayTime(at, new Date(2026, 11, 12))).toBe("Nov 30, 10:25");
  expect(formatDayTime(at, new Date(2027, 0, 2))).toBe("Nov 30, 2026, 10:25");
});

test("a bad date is empty, never an ISO string or Invalid Date", () => {
  expect(formatDay("nope")).toBe("");
  expect(formatDayTime("nope")).toBe("");
  expect(formatCalendarDay(null)).toBeNull();
  expect(formatCalendarDay("2026-12-01")).toBe("Dec 1");
});

test("money is pesos with two decimals and grouped thousands", () => {
  expect(formatPeso(1500)).toBe("₱1,500.00");
  expect(formatPeso(1234567.5)).toBe("₱1,234,567.50");
  expect(formatPeso(0)).toBe("₱0.00");
  expect(formatPeso(-20)).toBe("-₱20.00");
});

test("weekdays and the chief's due text use the same parts", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { dueText, dayText } = require("../logic/chiefActions") as typeof import("../logic/chiefActions");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { formatWeekday, dueLabel, ago } = require("../logic/format") as typeof import("../logic/format");
  const monday = new Date(2026, 11, 7, 17, 0);
  expect(formatWeekday(monday)).toBe("Mon");
  expect(formatWeekday(monday, true)).toBe("Monday");
  expect(dueText(monday)).toBe("Mon, Dec 7, 17:00");
  expect(dayText(3, new Date(2026, 11, 4))).toBe("Mon, Dec 7");
  expect(dueLabel(monday.toISOString())).toBe("Due Dec 7, 17:00");
  expect(ago(new Date(2026, 11, 2).toISOString(), new Date(2026, 11, 7))).toBe("Dec 2");
});
