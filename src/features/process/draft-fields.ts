export type DraftFields = Record<string, string | boolean>;

export function sameDraftFields<T extends DraftFields>(left: T, right: T) {
  return (
    Object.keys(left).length === Object.keys(right).length &&
    Object.keys(left).every((key) => left[key] === right[key])
  );
}

/** Refresh saved metadata without replacing a manager's unsaved edits. */
export function rebaseDraftFields<T extends DraftFields>(state: { base: T; values: T }, saved: T) {
  if (sameDraftFields(state.base, saved)) return state;
  const wasClean = sameDraftFields(state.values, state.base);
  return { base: saved, values: wasClean ? saved : state.values };
}
