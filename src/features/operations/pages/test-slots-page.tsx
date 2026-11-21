import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/app/chip";
import { QueryFeedback } from "@/components/app/query-feedback";
import { SummaryCard } from "@/components/app/summary-card";
import { formatCurrency, formatInteger } from "@/lib/format";
import { useTestSlotSummary } from "../api/test-slot-queries";
import {
  AD_TEST_STATUS,
  AWARENESS_LEVELS,
  adTestIsBacklog,
  adTestStatusTone,
} from "../model/test-slot";

/** Ad tests / idea bank across every visible client. Functional baseline. */
export function TestSlotsPage() {
  const testsQuery = useTestSlotSummary();
  const tests = useMemo(() => testsQuery.data ?? [], [testsQuery.data]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [awareness, setAwareness] = useState("");

  const rows = useMemo(
    () =>
      tests
        .filter((test) => !status || test.status === status)
        .filter((test) => !awareness || test.awareness_level === awareness)
        .filter((test) => {
          const term = search.trim().toLowerCase();
          if (!term) return true;
          return [test.client_name, test.hook, test.angle, test.campaign]
            .filter(Boolean)
            .some((value) => value!.toLowerCase().includes(term));
        }),
    [tests, status, awareness, search],
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Ad tests</h1>
        <p className="text-sm text-muted-foreground">
          Idea bank and ad tests for every client. Add and edit them on the client's Ad tests tab.
        </p>
      </div>

      {(testsQuery.isPending || testsQuery.isError) && (
        <QueryFeedback
          error={testsQuery.isError}
          loadingLabel="Loading ad tests..."
          errorLabel="Couldn't load the ad tests."
          onRetry={() => void testsQuery.refetch()}
          retrying={testsQuery.isFetching}
        />
      )}

      {!testsQuery.isPending && !testsQuery.isError && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SummaryCard label="Tests" value={String(tests.length)} />
            <SummaryCard label="Backlog" value={String(tests.filter(adTestIsBacklog).length)} />
            <SummaryCard
              label="Live"
              value={String(tests.filter((test) => test.status === "Live").length)}
            />
            <SummaryCard
              label="Winners"
              value={String(tests.filter((test) => test.status === "Winner").length)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              placeholder="Search client, hook or campaign"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-9 w-64"
            />
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">Status: all</option>
              {AD_TEST_STATUS.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
            <select
              value={awareness}
              onChange={(event) => setAwareness(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">Awareness: all</option>
              {AWARENESS_LEVELS.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Client</th>
                  <th className="px-3 py-2 font-medium">Hook / angle</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Awareness</th>
                  <th className="px-3 py-2 font-medium">Format</th>
                  <th className="px-3 py-2 text-right font-medium">Spend</th>
                  <th className="px-3 py-2 text-right font-medium">Leads</th>
                  <th className="px-3 py-2 text-right font-medium">CPL</th>
                  <th className="px-3 py-2 text-right font-medium">Booked</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-6 text-center text-muted-foreground">
                      No ad tests match these filters.
                    </td>
                  </tr>
                )}
                {rows.map((test) => (
                  <tr key={test.id} className="border-b border-border last:border-0">
                    <td className="px-3 py-2">
                      <Link
                        to="/clients/$clientId"
                        params={{ clientId: test.client_id }}
                        className="font-medium hover:underline"
                      >
                        {test.client_name}
                      </Link>
                    </td>
                    <td className="px-3 py-2">{test.hook || test.angle || "—"}</td>
                    <td className="px-3 py-2">
                      <Chip tone={adTestStatusTone[test.status]}>{test.status}</Chip>
                    </td>
                    <td className="px-3 py-2 text-xs">{test.awareness_level ?? "—"}</td>
                    <td className="px-3 py-2 text-xs">{test.format ?? "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatCurrency(test.spend)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatInteger(test.leads)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatCurrency(test.cpl)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatInteger(test.booked_calls)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
