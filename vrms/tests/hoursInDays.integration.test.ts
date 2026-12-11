// QA (defense build): hours on an issue in working days as well as hours. 1 d = 8 h; the hours
// sent (hoursSpent) are unchanged.
import { DAYS_MAX, HOURS_MAX, joinDays, parseDays, splitDays, stepDays, stepHours } from "../logic/forms";
import { hoursText, WORKDAY_HOURS } from "../logic/myTickets";

describe("hours in working days", () => {
  it("a working day is 8 hours, never 24", () => {
    expect(WORKDAY_HOURS).toBe(8);
    expect(joinDays(1, 0)).toBe(8);
    expect(joinDays(2, 3)).toBe(19);
  });

  it("splits entered hours into whole days and the hours left", () => {
    expect(splitDays(null)).toEqual({ days: 0, hours: 0 });
    expect(splitDays(7.75)).toEqual({ days: 0, hours: 7.75 });
    expect(splitDays(19)).toEqual({ days: 2, hours: 3 });
    expect(splitDays(16.5)).toEqual({ days: 2, hours: 0.5 });
  });

  it("joins back to quarter hours, empty at 0, capped at the server's 200 h", () => {
    expect(joinDays(0, 0)).toBeNull();
    expect(joinDays(0, 1.1)).toBe(1);
    expect(joinDays(1, 10)).toBe(18);
    expect(joinDays(30, 0)).toBe(HOURS_MAX);
    expect(DAYS_MAX).toBe(25);
  });

  it("the day stepper keeps the hours part and never goes below 0 days", () => {
    expect(stepDays(null, 1)).toBe(8);
    expect(stepDays(3, 1)).toBe(11);
    expect(stepDays(11, -1)).toBe(3);
    expect(stepDays(3, -1)).toBe(3);
    expect(stepDays(8, -1)).toBeNull();
    // The quarter hour stepper rolls over into a day
    expect(splitDays(stepHours(7.75, 1))).toEqual({ days: 1, hours: 0 });
  });

  it("reads typed days as whole days", () => {
    expect(parseDays("")).toBe(0);
    expect(parseDays("2")).toBe(2);
    expect(parseDays("2.7")).toBe(2);
    expect(parseDays("99")).toBe(DAYS_MAX);
    expect(parseDays("x")).toBeNull();
  });

  it("shows long jobs as days and hours", () => {
    expect(hoursText(1)).toBe("1.0 h");
    expect(hoursText(7.5)).toBe("7.5 h");
    expect(hoursText(8)).toBe("1 d");
    expect(hoursText(19)).toBe("2 d 3 h");
    expect(hoursText(18.5)).toBe("2 d 2.5 h");
  });
});
