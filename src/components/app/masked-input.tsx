import {
  useCallback,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type KeyboardEvent,
  type Ref,
} from "react";
import { Input } from "@/components/ui/input";
import { formatWithCaret } from "@/lib/us-format";

type MaskedInputProps = Omit<ComponentProps<typeof Input>, "value" | "onChange" | "ref"> & {
  ref?: Ref<HTMLInputElement>;
  value: string;
  onValueChange: (value: string) => void;
  /** Reformats the raw text on every keystroke (see src/lib/us-format.ts). */
  mask: (raw: string) => string;
  /** Optional final format when the field loses focus ("$3,100" -> "$3,100.00"). */
  blurMask?: ((value: string) => string) | undefined;
  /** Keep the caret relative to the end instead of the start (dates). */
  caretAnchor?: "start" | "end";
};

const isSignificant = (char: string | undefined) =>
  char !== undefined && ((char >= "0" && char <= "9") || char === ".");

/**
 * A text input that formats as you type (US money, counts, dates) and keeps
 * the caret where the user is typing. Backspace right after a separator
 * ("," or "/") deletes the digit before it instead of doing nothing.
 */
export function MaskedInput({
  value,
  onValueChange,
  mask,
  blurMask,
  caretAnchor = "start",
  onBlur,
  onKeyDown,
  ref: forwardedRef,
  ...props
}: MaskedInputProps) {
  const ref = useRef<HTMLInputElement | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const setRef = useCallback(
    (node: HTMLInputElement | null) => {
      ref.current = node;
      if (typeof forwardedRef === "function") forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    },
    [forwardedRef],
  );

  useLayoutEffect(() => {
    const input = ref.current;
    const caret = pendingCaret.current;
    pendingCaret.current = null;
    if (input && caret !== null && document.activeElement === input) {
      input.setSelectionRange(caret, caret);
    }
  });

  function apply(input: HTMLInputElement, raw: string, caret: number) {
    const next = formatWithCaret(raw, caret, mask, { anchor: caretAnchor });
    if (next.value === value) {
      // No re-render will follow: put the text and caret back right away.
      input.value = next.value;
      input.setSelectionRange(next.caret, next.caret);
      return;
    }
    pendingCaret.current = next.caret;
    onValueChange(next.value);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    onKeyDown?.(event);
    if (event.defaultPrevented || event.key !== "Backspace") return;
    const input = event.currentTarget;
    const start = input.selectionStart ?? 0;
    if (start !== input.selectionEnd || start === 0 || isSignificant(value[start - 1])) return;
    let digit = start - 1;
    while (digit >= 0 && !isSignificant(value[digit])) digit -= 1;
    if (digit < 0) return;
    event.preventDefault();
    apply(input, value.slice(0, digit) + value.slice(start), digit);
  }

  return (
    <Input
      {...props}
      ref={setRef}
      type="text"
      autoComplete="off"
      value={value}
      onChange={(event) =>
        apply(
          event.target,
          event.target.value,
          event.target.selectionStart ?? event.target.value.length,
        )
      }
      onKeyDown={handleKeyDown}
      onBlur={(event) => {
        if (blurMask) {
          const formatted = blurMask(value);
          if (formatted !== value) onValueChange(formatted);
        }
        onBlur?.(event);
      }}
    />
  );
}
