// Build 5, F-5: a move from the ticket's bar names its outcome instead of "Done".
import { moveDoneText } from "../logic/moves";

test("each move says what happened", () => {
  expect(moveDoneText("ASSIGNED", "IN_PROGRESS")).toEqual({ title: "Work started", sub: "Steps are open" });
  expect(moveDoneText("ON_HOLD", "IN_PROGRESS")).toEqual({ title: "Job resumed" });
  expect(moveDoneText("IN_PROGRESS", "ON_HOLD")).toEqual({ title: "Put on hold" });
  expect(moveDoneText("IN_PROGRESS", "FOR_VERIFICATION")).toEqual({ title: "Sent to the chief", sub: "The chief gets a push" });
});
