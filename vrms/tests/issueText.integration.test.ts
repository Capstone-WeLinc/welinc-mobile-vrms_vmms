import { issueCategory, issueLines, issueText } from "../logic/issueText";
import type { TicketView } from "../types";

const issue = (description: string, categoryName: string | null = null) => ({ description, categoryName });
const ticket = (issues: object[], issueDescription = "") => ({ issues, issueDescription }) as unknown as TicketView;

test("a prefix goes only at the start or after a comma", () => {
  expect(issueText("[Electrical] Wiring check")).toBe("Wiring check");
  expect(issueText("[Brakes] Pads worn, [Engine] Oil leak")).toBe("Pads worn, Oil leak");
  expect(issueText("Replace fuse [F12] in the box")).toBe("Replace fuse [F12] in the box");
});

test("the category comes from the issue, else from its prefix", () => {
  expect(issueCategory(issue("[Other] Wiring", "Electrical"))).toBe("Electrical");
  expect(issueCategory(issue("[Electrical] Wiring"))).toBe("Electrical");
  expect(issueCategory(issue("Wiring"))).toBeNull();
});

test("a row shows the first issue, its category and how many more", () => {
  expect(issueLines(ticket([issue("[Brakes] Pads worn"), issue("[Engine] Leak")]))).toEqual({ title: "Pads worn", caption: "Brakes · +1 more" });
  expect(issueLines(ticket([issue("Pads worn")]))).toEqual({ title: "Pads worn", caption: null });
  expect(issueLines(ticket([], "[Brakes] Pads worn"))).toEqual({ title: "Pads worn", caption: null });
});
