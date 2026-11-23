import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/app/chip";
import { QueryFeedback } from "@/components/app/query-feedback";
import { supabase } from "@/integrations/supabase/client";
import type { TablesUpdate } from "@/integrations/supabase/types";
import { invalidateAfterWrite } from "@/features/data-sync";
import { runWrite } from "@/lib/db";
import { formatCurrency, formatInteger, formatPercentage } from "@/lib/format";
import { toNumOrNull } from "@/lib/am";
import { useCanWrite } from "@/features/management/queries";
import { useClientTestSlots } from "../api/test-slot-queries";
import {
  AD_FORMATS,
  AD_TEST_STATUS,
  AWARENESS_LEVELS,
  adTestStatusTone,
  type AdFormat,
  type AdTest,
  type AdTestStatus,
  type AwarenessLevel,
} from "../model/test-slot";
import { operationsKeys } from "../query-keys";

const selectClass = "h-8 rounded-md border border-input bg-background px-2 text-xs";

/** Ad tests / idea bank of one client. Functional baseline; layout is for the front-end pass. */
export function ClientTestSlots({ clientId }: { clientId: string }) {
  const queryClient = useQueryClient();
  const testsQuery = useClientTestSlots(clientId);
  const tests = testsQuery.data ?? [];
  const [hook, setHook] = useState("");
  const [angle, setAngle] = useState("");
  const [awareness, setAwareness] = useState<AwarenessLevel | "">("");
  const [format, setFormat] = useState<AdFormat | "">("");
  const [editing, setEditing] = useState<string | null>(null);
  const canWrite = useCanWrite();

  async function refresh() {
    await invalidateAfterWrite(queryClient, "ad_tests");
  }

  async function addIdea() {
    if (!hook.trim() && !angle.trim()) return;
    const ok = await runWrite(
      supabase.from("ad_tests").insert({
        client_id: clientId,
        hook: hook.trim() || null,
        angle: angle.trim() || null,
        awareness_level: awareness || null,
        format: format || null,
      }),
      { error: "Couldn't add this idea", success: "Idea added" },
    );
    if (!ok) return;
    setHook("");
    setAngle("");
    setAwareness("");
    setFormat("");
    await refresh();
  }

  async function update(id: string, patch: TablesUpdate<"ad_tests">) {
    const ok = await runWrite(supabase.from("ad_tests").update(patch).eq("id", id), {
      error: "Couldn't save this ad test",
    });
    if (ok) await refresh();
    return ok;
  }

  async function remove(id: string) {
    const ok = await runWrite(supabase.from("ad_tests").delete().eq("id", id), {
      error: "Couldn't delete this ad test",
    });
    if (ok) await refresh();
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-extrabold tracking-[-0.015em]">Ad tests</h2>
        <span className="text-xs text-muted-foreground">
          {tests.filter((test) => test.status === "Live").length} live ·{" "}
          {tests.filter((test) => test.status === "Winner").length} winners · {tests.length} total
        </span>
      </div>

      {canWrite && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3">
          <Input
            value={hook}
            onChange={(event) => setHook(event.target.value)}
            placeholder="Hook"
            className="h-8 min-w-[180px] flex-1 text-sm"
          />
          <Input
            value={angle}
            onChange={(event) => setAngle(event.target.value)}
            placeholder="Angle / hypothesis"
            className="h-8 min-w-[180px] flex-1 text-sm"
          />
          <select
            value={awareness}
            onChange={(event) => setAwareness(event.target.value as AwarenessLevel | "")}
            className={selectClass}
          >
            <option value="">Awareness</option>
            {AWARENESS_LEVELS.map((level) => (
              <option key={level}>{level}</option>
            ))}
          </select>
          <select
            value={format}
            onChange={(event) => setFormat(event.target.value as AdFormat | "")}
            className={selectClass}
          >
            <option value="">Format</option>
            {AD_FORMATS.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
          <Button type="button" size="sm" onClick={() => void addIdea()}>
            Add idea
          </Button>
        </div>
      )}

      <div className="rounded-xl border border-border bg-card">
        {(testsQuery.isPending || testsQuery.isError) && (
          <div className="p-3">
            <QueryFeedback
              error={testsQuery.isError}
              loadingLabel="Loading ad tests..."
              errorLabel="Couldn't load this client's ad tests."
              onRetry={() => void testsQuery.refetch()}
              retrying={testsQuery.isFetching}
            />
          </div>
        )}
        {!testsQuery.isPending && !testsQuery.isError && tests.length === 0 && (
          <p className="px-4 py-3 text-sm text-muted-foreground">No ad ideas yet.</p>
        )}
        <div className="divide-y divide-border">
          {tests.map((test) => (
            <div key={test.id} className="space-y-2 px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-[160px] flex-1 text-sm font-medium">
                  {test.hook || test.angle || "Untitled idea"}
                </span>
                <Chip tone={adTestStatusTone[test.status]}>{test.status}</Chip>
                {test.awareness_level && <Chip>{test.awareness_level}</Chip>}
                {test.format && <Chip>{test.format}</Chip>}
                {canWrite && (
                  <select
                    value={test.status}
                    onChange={(event) =>
                      void update(test.id, { status: event.target.value as AdTestStatus })
                    }
                    className={selectClass}
                    aria-label="Status"
                  >
                    {AD_TEST_STATUS.map((status) => (
                      <option key={status}>{status}</option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  className="text-xs text-muted-foreground hover:underline"
                  onClick={() => setEditing(editing === test.id ? null : test.id)}
                >
                  {editing === test.id ? "Close" : canWrite ? "Edit" : "Details"}
                </button>
              </div>
              <p className="text-xs text-muted-foreground">
                Spend {formatCurrency(test.spend)} · Leads {formatInteger(test.leads)} · Booked{" "}
                {formatInteger(test.booked_calls)} · CTR {formatPercentage(test.ctr)} · CPL{" "}
                {formatCurrency(test.cpl)} · Cost/booked {formatCurrency(test.cost_per_booked_call)}
              </p>
              {editing === test.id && (
                <AdTestEditor
                  test={test}
                  readOnly={!canWrite}
                  onSave={async (patch) => {
                    if (await update(test.id, patch)) setEditing(null);
                  }}
                  onDelete={() => void remove(test.id)}
                />
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const TEXT_FIELDS = [
  ["hook", "Hook"],
  ["angle", "Angle / hypothesis"],
  ["creative_link", "Creative link"],
  ["campaign", "Campaign"],
  ["ad_set", "Ad set"],
  ["notes", "Notes"],
] as const;

const NUMBER_FIELDS = [
  ["spend", "Spend"],
  ["impressions", "Impressions"],
  ["clicks", "Clicks"],
  ["leads", "Leads"],
  ["booked_calls", "Booked calls"],
] as const;

function AdTestEditor({
  test,
  readOnly = false,
  onSave,
  onDelete,
}: {
  test: AdTest;
  /** Viewer: same fields, disabled, without Save or Delete. */
  readOnly?: boolean;
  onSave: (patch: TablesUpdate<"ad_tests">) => Promise<void>;
  onDelete: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const [key] of TEXT_FIELDS) initial[key] = test[key] ?? "";
    for (const [key] of NUMBER_FIELDS) initial[key] = test[key] == null ? "" : String(test[key]);
    initial["start_date"] = test.start_date ?? "";
    initial["end_date"] = test.end_date ?? "";
    return initial;
  });
  const set = (key: string, value: string) =>
    setValues((current) => ({ ...current, [key]: value }));

  function buildPatch(): TablesUpdate<"ad_tests"> {
    const patch: TablesUpdate<"ad_tests"> = {
      start_date: values["start_date"] || null,
      end_date: values["end_date"] || null,
    };
    for (const [key] of TEXT_FIELDS) patch[key] = values[key]?.trim() || null;
    for (const [key] of NUMBER_FIELDS) patch[key] = toNumOrNull(values[key] ?? "");
    return patch;
  }

  return (
    <fieldset disabled={readOnly} className="grid gap-2 sm:grid-cols-2">
      {TEXT_FIELDS.map(([key, label]) => (
        <Input
          key={key}
          value={values[key]}
          onChange={(event) => set(key, event.target.value)}
          placeholder={label}
          className="h-8 text-sm"
        />
      ))}
      <Input
        type="date"
        value={values["start_date"]}
        onChange={(event) => set("start_date", event.target.value)}
        className="h-8 text-sm"
        aria-label="Start date"
      />
      <Input
        type="date"
        value={values["end_date"]}
        onChange={(event) => set("end_date", event.target.value)}
        className="h-8 text-sm"
        aria-label="End date"
      />
      {NUMBER_FIELDS.map(([key, label]) => (
        <Input
          key={key}
          type="number"
          min="0"
          value={values[key]}
          onChange={(event) => set(key, event.target.value)}
          placeholder={label}
          className="h-8 text-sm"
        />
      ))}
      {!readOnly && (
        <div className="flex gap-2 sm:col-span-2">
          <Button type="button" size="sm" onClick={() => void onSave(buildPatch())}>
            Save
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onDelete}>
            Delete
          </Button>
        </div>
      )}
    </fieldset>
  );
}
