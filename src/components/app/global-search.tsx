import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ChartColumn, FileCheck, FlaskConical, Search, X, type LucideIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { InitialsAvatar } from "@/components/app/grouped-list";
import { getRequirementGrid } from "@/features/operations/api/requirement-queries";
import { getAdTestOverview } from "@/features/operations/api/test-slot-queries";
import { operationsKeys } from "@/features/operations/query-keys";
import { getClientOverview } from "@/features/portfolio/queries";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { cn } from "@/lib/utils";
import { getReportsForSearch, globalSearchKeys } from "./global-search-data";
import {
  SEARCH_GROUPS,
  searchAdTests,
  searchAssets,
  searchClients,
  searchReports,
  type SearchClient,
  type SearchGroupKey,
  type SearchResult,
} from "./global-search-model";

const GROUP_ICON: Partial<Record<SearchGroupKey, LucideIcon>> = {
  assets: FileCheck,
  adTests: FlaskConical,
  reports: ChartColumn,
};

const GROUP_NOUN: Record<SearchGroupKey, string> = {
  clients: "clients",
  assets: "assets",
  adTests: "ad tests",
  reports: "reports",
};

function joinNouns(keys: SearchGroupKey[]) {
  const nouns = keys.map((key) => GROUP_NOUN[key]);
  if (nouns.length <= 1) return nouns.join("");
  return `${nouns.slice(0, -1).join(", ")} and ${nouns[nouns.length - 1]}`;
}

/**
 * Global search at the top of the content area. It finds clients, their
 * assets, ad tests and reports, grouped by type. Each group reads data the
 * viewer can already see (RLS), shares the cache of the matching screen and
 * loads only once the viewer starts searching. The list opens under the field
 * and is keyboard accessible (arrows move across groups, Enter opens, Esc
 * closes). This is not a command palette: no ⌘K.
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
  // Load the data only once the viewer starts searching.
  const [requested, setRequested] = useState(false);
  const load = enabled && requested;

  // Same keys and query functions as the Clients, Assets, Ad tests and Reports
  // screens, so the search reuses (and refreshes with) their cache.
  const clientsQuery = useQuery({
    queryKey: portfolioKeys.overview(),
    queryFn: getClientOverview,
    enabled: load,
  });
  const assetsQuery = useQuery({
    queryKey: operationsKeys.requirementGrid(),
    queryFn: getRequirementGrid,
    enabled: load,
  });
  const adTestsQuery = useQuery({
    queryKey: operationsKeys.adTestOverview(),
    queryFn: getAdTestOverview,
    enabled: load,
  });
  const reportsQuery = useQuery({
    queryKey: globalSearchKeys.reports(),
    queryFn: getReportsForSearch,
    enabled: load,
  });

  const clientsById = useMemo(() => {
    const map = new Map<string, SearchClient>();
    for (const row of clientsQuery.data ?? []) map.set(row.client_id, row);
    return map;
  }, [clientsQuery.data]);

  const groups = useMemo(() => {
    // Assets, ad tests and reports show the client name, so they wait for the
    // client list (or its failure) before listing anything.
    const namesPending = clientsQuery.isPending;
    const state = {
      clients: {
        results: searchClients(clientsQuery.data ?? [], term),
        pending: clientsQuery.isPending,
        error: clientsQuery.isError,
      },
      assets: {
        results: namesPending ? [] : searchAssets(assetsQuery.data ?? [], clientsById, term),
        pending: namesPending || assetsQuery.isPending,
        error: assetsQuery.isError,
      },
      adTests: {
        results: namesPending ? [] : searchAdTests(adTestsQuery.data ?? [], clientsById, term),
        pending: namesPending || adTestsQuery.isPending,
        error: adTestsQuery.isError,
      },
      reports: {
        results: namesPending ? [] : searchReports(reportsQuery.data ?? [], clientsById, term),
        pending: namesPending || reportsQuery.isPending,
        error: reportsQuery.isError,
      },
    } satisfies Record<
      SearchGroupKey,
      { results: SearchResult[]; pending: boolean; error: boolean }
    >;
    return SEARCH_GROUPS.map(({ key, label }) => ({ key, label, ...state[key] }));
  }, [
    term,
    clientsById,
    clientsQuery.data,
    clientsQuery.isPending,
    clientsQuery.isError,
    assetsQuery.data,
    assetsQuery.isPending,
    assetsQuery.isError,
    adTestsQuery.data,
    adTestsQuery.isPending,
    adTestsQuery.isError,
    reportsQuery.data,
    reportsQuery.isPending,
    reportsQuery.isError,
  ]);

  const results = useMemo(() => groups.flatMap((group) => group.results), [groups]);
  const hasTerm = term.trim().length > 0;
  const showList = open && hasTerm;
  const currentIndex = Math.min(activeIndex, results.length - 1);
  const activeResult = currentIndex >= 0 ? results[currentIndex] : undefined;
  const optionId = (index: number) => `${listId}-option-${index}`;

  // Keep the highlighted option visible while moving with the arrow keys.
  useEffect(() => {
    if (!showList || currentIndex < 0) return;
    document.getElementById(`${listId}-option-${currentIndex}`)?.scrollIntoView({
      block: "nearest",
    });
  }, [showList, currentIndex, listId]);

  if (!enabled) return null;

  const pendingKeys = groups.filter((group) => group.pending).map((group) => group.key);
  const errorKeys = groups.filter((group) => group.error).map((group) => group.key);

  function openResult(result: SearchResult) {
    setOpen(false);
    setTerm("");
    inputRef.current?.blur();
    if (result.testId || !result.clientId) {
      void navigate({ to: "/test-slots", search: result.testId ? { test: result.testId } : {} });
      return;
    }
    void navigate({
      to: "/clients/$clientId",
      params: { clientId: result.clientId },
      search: result.section ? { section: result.section } : {},
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!hasTerm) return;
      event.preventDefault();
      setOpen(true);
      if (results.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex(
        (index) => (Math.min(index, results.length - 1) + step + results.length) % results.length,
      );
    } else if (event.key === "Enter") {
      if (showList && activeResult) {
        event.preventDefault();
        openResult(activeResult);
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

  let status: string | null = null;
  if (results.length === 0) {
    if (pendingKeys.length > 0) status = "Searching...";
    else if (errorKeys.length === groups.length)
      status = "Couldn't load search results. Try again in a moment.";
    else status = `No results for "${term.trim()}".`;
  }
  const loadingNote =
    results.length > 0 && pendingKeys.length > 0 ? `Loading ${joinNouns(pendingKeys)}...` : null;
  const errorNote =
    errorKeys.length > 0 && errorKeys.length < groups.length
      ? `Couldn't load ${joinNouns(errorKeys)}.`
      : null;

  let optionIndex = -1;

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
          aria-activedescendant={showList && activeResult ? optionId(currentIndex) : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder="Search clients, assets, ad tests, reports"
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
          className="h-full min-w-0 flex-1 truncate bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground md:text-[13px]"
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
          <div
            id={listId}
            role="listbox"
            aria-label="Search results"
            className="max-h-[min(420px,65vh)] overflow-y-auto"
          >
            {groups.map((group) => {
              if (group.results.length === 0) return null;
              const headerId = `${listId}-${group.key}`;
              const Icon = GROUP_ICON[group.key];
              return (
                <div
                  key={group.key}
                  role="group"
                  aria-labelledby={headerId}
                  className="pb-1 not-first:border-t not-first:border-separator not-first:pt-1"
                >
                  <div
                    id={headerId}
                    className="px-2.5 pt-1 pb-1 text-xs font-semibold text-muted-foreground"
                  >
                    {group.label}
                  </div>
                  {group.results.map((result) => {
                    optionIndex += 1;
                    const index = optionIndex;
                    const active = index === currentIndex;
                    return (
                      <div
                        key={result.id}
                        id={optionId(index)}
                        role="option"
                        aria-selected={active}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => openResult(result)}
                        className={cn(
                          "flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5",
                          active && "bg-primary-fill text-primary-fill-foreground",
                        )}
                      >
                        {Icon ? (
                          <span
                            aria-hidden="true"
                            className={cn(
                              "grid size-7 shrink-0 place-items-center rounded-[7px]",
                              active
                                ? "bg-primary-fill-foreground/20"
                                : "bg-fill text-muted-foreground",
                            )}
                          >
                            <Icon className="h-3.5 w-3.5" strokeWidth={2} />
                          </span>
                        ) : (
                          <InitialsAvatar
                            name={result.avatarName}
                            className="size-7 rounded-[7px] text-[11px]"
                          />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium">
                            {result.title}
                          </span>
                          {result.detail && (
                            <span
                              className={cn(
                                "block truncate text-xs",
                                active
                                  ? "text-primary-fill-foreground/80"
                                  : "text-muted-foreground",
                              )}
                            >
                              {result.detail}
                            </span>
                          )}
                        </span>
                        {result.badge && (
                          <span
                            className={cn(
                              "shrink-0 text-xs",
                              active ? "text-primary-fill-foreground/80" : "text-muted-foreground",
                            )}
                          >
                            {result.badge}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
          {(status || loadingNote || errorNote) && (
            <div role="status" className="px-2.5 pt-0.5 pb-1.5 text-[13px] text-muted-foreground">
              {status && <p>{status}</p>}
              {loadingNote && <p className="text-xs">{loadingNote}</p>}
              {errorNote && <p className="text-xs">{errorNote}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
