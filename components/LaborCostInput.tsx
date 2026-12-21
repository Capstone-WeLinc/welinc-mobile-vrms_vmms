import { useState } from "react";
import { TextInput, type TextInputProps } from "react-native";

type Props = Omit<TextInputProps, "value" | "onChangeText"> & {
  /** The saved number; the box shows it when nothing is being typed. */
  value: number | null;
  onChangeText: (text: string) => void;
  /** Drops what cannot be part of the amount, so the box shows only what is kept. */
  clean?: (text: string) => string;
};

/**
 * A money box that keeps what was typed while it has focus. The number alone cannot: "1500." is
 * 1500, so showing it back dropped the dot and the next digits joined the whole part (1500.50 became 150050).
 */
export function LaborCostInput({ value, onChangeText, clean, onBlur, ...rest }: Props) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <TextInput
      {...rest}
      value={typed ?? (value == null ? "" : String(value))}
      onChangeText={(text) => {
        setTyped(clean ? clean(text) : text);
        onChangeText(text);
      }}
      onBlur={(event) => {
        setTyped(null);
        onBlur?.(event);
      }}
    />
  );
}
