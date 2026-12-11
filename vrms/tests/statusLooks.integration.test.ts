import { priorityLabel, statusGroup, statusLabel } from "../logic/moves";
import { ICON, ui } from "../ui/tokens";

test("the five status groups mirror the web StatusBadge", () => {
  const groups = ["OPEN", "ASSIGNED", "ON_HOLD", "PENDING_APPROVAL", "IN_PROGRESS", "OUTSOURCED", "FOR_VERIFICATION", "CLOSED", "CANCELLED", "NEW_ONE"].map(statusGroup);
  expect(groups).toEqual(["waiting", "waiting", "waiting", "waiting", "working", "working", "signOff", "finished", "stopped", "stopped"]);
  expect(statusLabel("FOR_VERIFICATION")).toBe("For verification");
});

test("the group colours are the web's design tokens", () => {
  expect([ui.statusWaitingBg, ui.statusWaitingFg, ui.statusWorkingBg, ui.statusWorkingFg]).toEqual(["#fdf0d5", "#8a3b0c", "#eceefa", "#1a1f6e"]);
  expect([ui.statusSignOffBg, ui.statusSignOffFg, ui.statusFinishedBg, ui.statusFinishedFg]).toEqual(["#f1edfd", "#5b21b6", "#e3f5ec", "#05603a"]);
});

test("priority reads in sentence case, as the web badge", () => {
  expect(["CRITICAL", "HIGH", "MEDIUM", "LOW", ""].map(priorityLabel)).toEqual(["Critical", "High", "Medium", "Low", ""]);
  expect([ui.priorityCriticalBg, ui.priorityHighBg, ui.priorityRoutineBg]).toEqual(["#b42318", "#faefc8", "#f1f3f6"]);
});

test("button tones map 1:1 to the web's variant names", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { buttonVariant } = require("../ui/primitives") as typeof import("../ui/primitives");
  expect(["navy", "line", "soft", "danger", "gold"].map((tone) => buttonVariant(tone as never))).toEqual(["default", "outline", "ghost", "destructive", "commit"]);
  expect(buttonVariant("destructive")).toBe("destructive");
});

test("icons come in the web's two sizes and one stroke", () => {
  expect(ICON).toEqual({ md: 16, lg: 20, stroke: 2 });
});
