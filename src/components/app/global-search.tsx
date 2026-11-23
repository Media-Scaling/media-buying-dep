import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Search, X } from "lucide-react";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { InitialsAvatar } from "@/components/app/grouped-list";
import type { ClientOverviewRow } from "@/features/portfolio/client-overview";
import { getClientOverview } from "@/features/portfolio/queries";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { cpDisplayName } from "@/lib/am";
import { cn } from "@/lib/utils";

const MAX_RESULTS = 8;

type ClientResult = { row: ClientOverviewRow; rank: number };

function normalize(value: string | null | undefined) {
  return (value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * Client-side match over the client overview the app already loads (same
 * query and cache entry as the Overview and Clients screens). Names that start
 * with the term rank first, then any match in name, business, Client Partner
 * or niche.
 */
function searchClients(rows: ClientOverviewRow[], term: string): ClientResult[] {
  const query = normalize(term.trim());
  if (!query) return [];
  const results: ClientResult[] = [];
  for (const row of rows) {
    const title = normalize(row.business || row.name);
    const other = normalize(`${row.name} ${row.business ?? ""}`);
    const secondary = normalize(`${row.client_partner ?? ""} ${row.niche_name ?? ""}`);
    let rank = -1;
    if (title.startsWith(query)) rank = 0;
    else if (other.split(/\s+/).some((word) => word.startsWith(query))) rank = 1;
    else if (other.includes(query)) rank = 2;
    else if (secondary.includes(query)) rank = 3;
    if (rank >= 0) results.push({ row, rank });
  }
  return results
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        Number(a.row.is_inactive) - Number(b.row.is_inactive) ||
        (a.row.business || a.row.name).localeCompare(b.row.business || b.row.name),
    )
    .slice(0, MAX_RESULTS);
}

/**
 * Global search at the top of the content area. Today it finds clients; the
 * list opens under the field and is keyboard accessible (arrows + Enter, Esc
 * closes).
 *
 * TODO(redesign): add asset, ad test and report results here in a later step,
 * as extra groups in the same list. This is not a command palette: no ⌘K.
 */
export function GlobalSearch({
  enabled,
  className,
}: {
  /** False for roles that can't read the client portfolio: the field is hidden. */
  enabled: boolean;
  className?: string;
}) {
  const navigate = useNavigate();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  // Load the clients only once the viewer starts searching.
  const [requested, setRequested] = useState(false);

  const clientsQuery = useQuery({
    queryKey: portfolioKeys.overview(),
    queryFn: getClientOverview,
    enabled: enabled && requested,
  });

  const results = useMemo(
    () => searchClients(clientsQuery.data ?? [], term),
    [clientsQuery.data, term],
  );
  const hasTerm = term.trim().length > 0;
  const showList = open && hasTerm;
  const activeResult = results[Math.min(activeIndex, results.length - 1)];

  if (!enabled) return null;

  function openClient(clientId: string) {
    setOpen(false);
    setTerm("");
    inputRef.current?.blur();
    void navigate({ to: "/clients/$clientId", params: { clientId } });
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!hasTerm) return;
      event.preventDefault();
      setOpen(true);
      if (results.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((index) => (index + step + results.length) % results.length);
    } else if (event.key === "Enter") {
      if (showList && activeResult) {
        event.preventDefault();
        openClient(activeResult.row.client_id);
      }
    } else if (event.key === "Escape") {
      if (showList) {
        event.preventDefault();
        setOpen(false);
      } else if (term) {
        event.preventDefault();
        setTerm("");
      }
    }
  }

  const optionId = (index: number) => `${listId}-option-${index}`;

  return (
    <div className={cn("relative min-w-0", className)}>
      <div className="flex h-[34px] items-center gap-2 rounded-[10px] bg-fill px-3 text-muted-foreground focus-within:ring-[3px] focus-within:ring-ring">
        <Search className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="Search the Hub"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={
            showList && activeResult ? optionId(results.indexOf(activeResult)) : undefined
          }
          autoComplete="off"
          spellCheck={false}
          placeholder="Search clients"
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
            setActiveIndex(0);
            setOpen(true);
            setRequested(true);
          }}
          onFocus={() => {
            setRequested(true);
            setOpen(true);
          }}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground md:text-[13px]"
        />
        {term && (
          <button
            type="button"
            aria-label="Clear search"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setTerm("");
              inputRef.current?.focus();
            }}
            className="grid size-4 shrink-0 place-items-center rounded-full bg-muted-foreground/60 text-background hover:bg-muted-foreground"
          >
            <X className="h-2.5 w-2.5" strokeWidth={3} aria-hidden="true" />
          </button>
        )}
      </div>

      {showList && (
        <div
          className="absolute top-[calc(100%+6px)] right-0 left-0 z-40 overflow-hidden rounded-lg bg-popover p-1.5 text-popover-foreground shadow-popover backdrop-blur-xl sm:right-auto sm:w-[min(440px,calc(100vw-2rem))]"
          // Keep focus in the field while clicking a result.
          onMouseDown={(event) => event.preventDefault()}
        >
          <p className="px-2.5 pt-1 pb-1.5 text-xs font-semibold text-muted-foreground">Clients</p>
          <ul
            id={listId}
            role="listbox"
            aria-label="Clients"
            className="max-h-[min(360px,60vh)] overflow-y-auto"
          >
            {results.map(({ row }, index) => {
              const active = activeResult?.row.client_id === row.client_id;
              const details = [
                row.business ? row.name : null,
                row.client_partner ? cpDisplayName(row.client_partner) : null,
                row.niche_name,
              ].filter(Boolean);
              return (
                <li
                  key={row.client_id}
                  id={optionId(index)}
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => openClient(row.client_id)}
                  className={cn(
                    "flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5",
                    active && "bg-primary-fill text-primary-fill-foreground",
                  )}
                >
                  <InitialsAvatar
                    name={row.business || row.name}
                    className="size-7 rounded-[7px] text-[11px]"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">
                      {row.business || row.name}
                    </span>
                    {details.length > 0 && (
                      <span
                        className={cn(
                          "block truncate text-xs",
                          active ? "text-primary-fill-foreground/80" : "text-muted-foreground",
                        )}
                      >
                        {details.join(" · ")}
                      </span>
                    )}
                  </span>
                  {row.is_inactive && (
                    <span
                      className={cn(
                        "shrink-0 text-xs",
                        active ? "text-primary-fill-foreground/80" : "text-muted-foreground",
                      )}
                    >
                      {row.status_name}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {results.length === 0 && (
            <p role="status" className="px-2.5 pt-0.5 pb-2 text-[13px] text-muted-foreground">
              {clientsQuery.isPending
                ? "Loading clients..."
                : clientsQuery.isError
                  ? "Couldn't load clients. Try again in a moment."
                  : `No clients match "${term.trim()}".`}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
