// The chief's Labor cost box keeps what is typed: 1500.50 must not become 150050.
import { fireEvent, render } from "@testing-library/react-native";
import { useState } from "react";

import { LaborCostInput } from "../components/LaborCostInput";

const clean = (text: string) => text.replace(/[^0-9.]/g, "");

function Box({ onValue }: { onValue: (value: number | null) => void }) {
  const [value, setValue] = useState<number | null>(null);
  return (
    <LaborCostInput
      accessibilityLabel="Labor cost"
      value={value}
      clean={clean}
      onChangeText={(text) => {
        const parsed = text === "" || text === "." ? null : Number(clean(text));
        setValue(parsed);
        onValue(parsed);
      }}
    />
  );
}

test("typing 1500.50 key by key gives 1500.5, and the box shows what was typed", async () => {
  const onValue = jest.fn();
  const screen = await render(<Box onValue={onValue} />);
  const box = screen.getByLabelText("Labor cost");
  for (const text of ["1", "15", "150", "1500", "1500.", "1500.5", "1500.50"]) {
    await fireEvent.changeText(box, text);
    expect(screen.getByLabelText("Labor cost").props.value).toBe(text);
  }
  expect(onValue).toHaveBeenLastCalledWith(1500.5);
  await fireEvent(box, "blur");
  expect(screen.getByLabelText("Labor cost").props.value).toBe("1500.5");
});
