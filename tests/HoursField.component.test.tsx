// Send for verification: typing 8 or more hours in the Hours box must not add the day it just made.
import { fireEvent, render } from "@testing-library/react-native";
import { useState } from "react";

import { HoursField } from "../vrms/screens/SendFlowScreen";

jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context/jest/mock").default);
jest.mock("@react-navigation/native", () => ({ useFocusEffect: jest.fn(), useNavigation: () => ({}) }));
jest.mock("../vrms/hooks/useTicket", () => ({ useTicket: jest.fn() }));
jest.mock("../vrms/hooks/useSendDraft", () => ({ useSendDraft: jest.fn() }));
jest.mock("../vrms/hooks/useTicketPhotos", () => ({ pendingPhotos: jest.fn(), useTicketPhotos: jest.fn() }));
jest.mock("../vrms/camera/MultiShotCamera", () => ({ MultiShotCamera: () => null }));
jest.mock("../vrms/components/ticket/OtherTabs", () => ({ AddPhotoSheet: () => null }));
jest.mock("../vrms/components/ticket/pieces", () => ({ FixedBox: () => null, PhotoTile: () => null }));

function Field({ onValue }: { onValue: (hours: number | null) => void }) {
  const [hours, setHours] = useState<number | null>(null);
  return (
    <HoursField
      hours={hours}
      quick={[1]}
      typical={null}
      onChange={(next) => {
        setHours(next);
        onValue(next);
      }}
    />
  );
}

test.each([
  ["8.5", ["8", "8.", "8.5"], 8.5],
  ["12.5", ["1", "12", "12.", "12.5"], 12.5],
  ["100", ["1", "10", "100"], 100],
])("typing %s hours sends that many hours", async (_name, keys, expected) => {
  const onValue = jest.fn();
  const screen = await render(<Field onValue={onValue} />);
  const box = screen.getByLabelText("Hours on this issue");
  await fireEvent(box, "focus");
  for (const text of keys) await fireEvent.changeText(box, text);
  expect(onValue).toHaveBeenLastCalledWith(expected);
});

test("days kept while typing hours: 2 days and 8.5 hours is 24.5", async () => {
  const onValue = jest.fn();
  const screen = await render(<Field onValue={onValue} />);
  await fireEvent.changeText(screen.getByLabelText("Days on this issue"), "2");
  const box = screen.getByLabelText("Hours on this issue");
  await fireEvent(box, "focus");
  for (const text of ["8", "8.", "8.5"]) await fireEvent.changeText(box, text);
  expect(onValue).toHaveBeenLastCalledWith(24.5);
});
