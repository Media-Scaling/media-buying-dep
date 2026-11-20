/**
 * Cabeçalho de coluna ordenável. Genérico sobre a união de chaves da própria
 * página, então cada tela mantém seu `type SortKey = "name" | "status" | ...`
 * e ainda recebe props checadas.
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
    <th className={`px-4 pb-3 pt-0 font-semibold ${align === "right" ? "text-right" : "text-left"}`}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        aria-label={`Ordenar por ${label}`}
        className={`inline-flex items-center gap-1 rounded transition-colors hover:text-foreground ${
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
