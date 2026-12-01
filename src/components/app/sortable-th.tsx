/**
 * Sortable column header. Generic over the page's own key union, so each
 * screen keeps its `type SortKey = "name" | "status" | ...` and still gets
 * checked props.
 */
export function SortableTh<K extends string>({
  label,
  sortKey,
  currentKey,
  dir,
  onSort,
  align = "left",
}: {
  label: string;
  sortKey: K;
  currentKey: K;
  dir: "asc" | "desc";
  onSort: (key: K) => void;
  align?: "left" | "right" | undefined;
}) {
  const active = sortKey === currentKey;
  return (
    <th
      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}
      className={`px-3 py-2.5 text-xs font-semibold whitespace-nowrap ${align === "right" ? "text-right" : "text-left"}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        aria-label={`Sort by ${label}`}
        className={`inline-flex items-center gap-1 rounded-md transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none ${
          active ? "text-foreground" : ""
        } ${align === "right" ? "flex-row-reverse" : ""}`}
      >
        {label}
        <span aria-hidden="true" className={`text-[9px] leading-none ${active ? "" : "opacity-0"}`}>
          {dir === "asc" ? "▲" : "▼"}
        </span>
      </button>
    </th>
  );
}
