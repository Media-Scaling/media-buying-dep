import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Chip } from "@/components/app/chip";
import { MaskedInput } from "@/components/app/masked-input";
import { NumberMaskInput } from "@/components/app/metrics";
import { formatCurrency, formatPercentage, formatRoasValue } from "@/lib/format";
import { formatDateTyping } from "@/lib/us-format";
import { useAdTestActions, type AdTestIdea } from "../api/ad-test-mutations";
import {
  AD_FORMATS,
  AD_TEST_RUN_STATUS,
  AWARENESS_LEVELS,
  RUN_COUNT_FIELDS,
  RUN_MONEY_FIELDS,
  adTestStatusTone,
  adTestTitle,
  runDraftFromRun,
  runPatchFromDraft,
  type AdFormat,
  type AdTest,
  type AdTestDisplayStatus,
  type AdTestOverview,
  type AdTestRun,
  type AdTestRunStatus,
  type AwarenessLevel,
  type RunDraft,
} from "../model/test-slot";

const selectClass =
  "h-9 w-full cursor-pointer rounded-lg bg-card px-2.5 text-[13px] shadow-control focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 dark:bg-fill";

export function AdTestStatusChip({ status }: { status: AdTestDisplayStatus }) {
  return <Chip tone={adTestStatusTone[status]}>{status}</Chip>;
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

/** Disabled button with a reason readable on hover and keyboard focus. */
export function DisabledWithReason({ reason, children }: { reason: string; children: ReactNode }) {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} aria-label={reason} className="inline-flex rounded-full">
            {children}
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-64">{reason}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

const EMPTY_IDEA: AdTestIdea = {
  angle: "",
  hook: null,
  awareness_level: null,
  format: null,
  creative_link: null,
  notes: null,
};

/** Create or edit the idea of a test (angle, hook, awareness, format, creative, notes). */
export function AdTestIdeaDialog({
  title,
  description,
  submitLabel,
  initial = EMPTY_IDEA,
  onSubmit,
  onClose,
}: {
  title: string;
  description: string;
  submitLabel: string;
  initial?: AdTestIdea;
  onSubmit: (idea: AdTestIdea) => Promise<boolean>;
  onClose: () => void;
}) {
  const id = useId();
  const [values, setValues] = useState({
    angle: initial.angle,
    hook: initial.hook ?? "",
    awareness_level: initial.awareness_level ?? "",
    format: initial.format ?? "",
    creative_link: initial.creative_link ?? "",
    notes: initial.notes ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [angleError, setAngleError] = useState(false);
  const set = (key: keyof typeof values, value: string) =>
    setValues((current) => ({ ...current, [key]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!values.angle.trim()) {
      setAngleError(true);
      return;
    }
    setSaving(true);
    const ok = await onSubmit({
      angle: values.angle.trim(),
      hook: values.hook.trim() || null,
      awareness_level: (values.awareness_level || null) as AwarenessLevel | null,
      format: (values.format || null) as AdFormat | null,
      creative_link: values.creative_link.trim() || null,
      notes: values.notes.trim() || null,
    });
    if (ok) onClose();
    else setSaving(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-angle`}>Angle</Label>
            <Input
              id={`${id}-angle`}
              value={values.angle}
              onChange={(event) => {
                set("angle", event.target.value);
                if (event.target.value.trim()) setAngleError(false);
              }}
              placeholder="The hypothesis this test checks"
              aria-invalid={angleError}
              aria-describedby={angleError ? `${id}-angle-error` : undefined}
              required
              autoFocus
            />
            {angleError && (
              <p id={`${id}-angle-error`} className="text-xs text-destructive">
                Enter the angle.
              </p>
            )}
          </div>
          <Field id={`${id}-hook`} label="Hook">
            <Input
              id={`${id}-hook`}
              value={values.hook}
              onChange={(event) => set("hook", event.target.value)}
              placeholder="Opening line or visual"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id={`${id}-awareness`} label="Awareness level">
              <select
                id={`${id}-awareness`}
                value={values.awareness_level}
                onChange={(event) => set("awareness_level", event.target.value)}
                className={selectClass}
              >
                <option value="">Not set</option>
                {AWARENESS_LEVELS.map((level) => (
                  <option key={level}>{level}</option>
                ))}
              </select>
            </Field>
            <Field id={`${id}-format`} label="Format">
              <select
                id={`${id}-format`}
                value={values.format}
                onChange={(event) => set("format", event.target.value)}
                className={selectClass}
              >
                <option value="">Not set</option>
                {AD_FORMATS.map((format) => (
                  <option key={format}>{format}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field id={`${id}-creative`} label="Creative link">
            <Input
              id={`${id}-creative`}
              type="url"
              inputMode="url"
              value={values.creative_link}
              onChange={(event) => set("creative_link", event.target.value)}
              placeholder="https://"
            />
          </Field>
          <Field id={`${id}-notes`} label="Notes">
            <Textarea
              id={`${id}-notes`}
              value={values.notes}
              onChange={(event) => set("notes", event.target.value)}
              rows={3}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Start a run of one test for a client picked from the list. */
export function StartRunDialog({
  test,
  clients,
  onClose,
}: {
  test: Pick<AdTestOverview, "test_id" | "angle" | "hook">;
  clients: ReadonlyArray<{ id: string; name: string; inactive: boolean }>;
  onClose: () => void;
}) {
  const id = useId();
  const { startRun } = useAdTestActions();
  const [clientId, setClientId] = useState("");
  const [saving, setSaving] = useState(false);
  const active = clients.filter((client) => !client.inactive);
  const inactive = clients.filter((client) => client.inactive);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!clientId) return;
    setSaving(true);
    if (await startRun(test.test_id, clientId)) onClose();
    else setSaving(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Start run</DialogTitle>
            <DialogDescription>
              Run "{adTestTitle(test)}" for one client. It starts as Briefed; past runs stay in the
              history.
            </DialogDescription>
          </DialogHeader>
          <Field id={`${id}-client`} label="Client">
            <select
              id={`${id}-client`}
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
              className={selectClass}
              required
              autoFocus
            >
              <option value="">Select a client</option>
              <optgroup label="Active">
                {active.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                  </option>
                ))}
              </optgroup>
              {inactive.length > 0 && (
                <optgroup label="Paused or churned">
                  {inactive.map((client) => (
                    <option key={client.id} value={client.id}>
                      {client.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !clientId}>
              {saving ? "Starting..." : "Start run"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Client profile: start an idle test (no open run, not archived) for this client. */
export function RunExistingTestDialog({
  clientId,
  clientName,
  tests,
  onClose,
}: {
  clientId: string;
  clientName: string;
  tests: ReadonlyArray<Pick<AdTestOverview, "test_id" | "angle" | "hook" | "format">>;
  onClose: () => void;
}) {
  const id = useId();
  const { startRun } = useAdTestActions();
  const [testId, setTestId] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!testId) return;
    setSaving(true);
    if (await startRun(testId, clientId)) onClose();
    else setSaving(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Run an existing test</DialogTitle>
            <DialogDescription>
              Pick a test that is not running anywhere to start it for {clientName}.
            </DialogDescription>
          </DialogHeader>
          {tests.length === 0 ? (
            <p className="rounded-lg bg-muted/50 px-3 py-4 text-center text-sm text-muted-foreground">
              Every test is running or archived. Create a new test instead.
            </p>
          ) : (
            <Field id={`${id}-test`} label="Test">
              <select
                id={`${id}-test`}
                value={testId}
                onChange={(event) => setTestId(event.target.value)}
                className={selectClass}
                required
                autoFocus
              >
                <option value="">Select a test</option>
                {tests.map((test) => (
                  <option key={test.test_id} value={test.test_id}>
                    {adTestTitle(test)}
                    {test.format ? ` (${test.format})` : ""}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !testId}>
              {saving ? "Starting..." : "Start run"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Ratios the database computes from the run's totals. */
export function RunRatios({ run }: { run: AdTestRun }) {
  const items: Array<[string, string]> = [
    ["CTR", formatPercentage(run.ctr)],
    ["CPC", formatCurrency(run.cpc)],
    ["CPL", formatCurrency(run.cpl)],
    ["Cost per booked call", formatCurrency(run.cost_per_booked_call)],
    ["Cost per sale", formatCurrency(run.cost_per_sale)],
    ["ROAS", formatRoasValue(run.roas)],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-muted/50 p-3 text-xs sm:grid-cols-3">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Edit one run: status, campaign, ad set, dates, totals and notes. */
export function RunEditorDialog({
  run,
  testTitle,
  clientName,
  readOnly,
  onClose,
}: {
  run: AdTestRun;
  testTitle: string;
  clientName: string;
  readOnly: boolean;
  onClose: () => void;
}) {
  const id = useId();
  const { updateRun, deleteRun } = useAdTestActions();
  const [draft, setDraft] = useState<RunDraft>(() => runDraftFromRun(run));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof RunDraft>(key: K, value: RunDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setError(null);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (readOnly) return;
    const result = runPatchFromDraft(draft);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSaving(true);
    if (await updateRun(run.id, result.patch)) onClose();
    else setSaving(false);
  }

  async function remove() {
    if (
      !window.confirm(`Delete this run of "${testTitle}" for ${clientName}? This can't be undone.`)
    )
      return;
    setSaving(true);
    if (await deleteRun(run.id)) onClose();
    else setSaving(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <form onSubmit={submit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{readOnly ? "Run details" : "Edit run"}</DialogTitle>
            <DialogDescription>
              "{testTitle}" for {clientName}. Winner or Loser finishes the run, so the test can
              start again for any client.
            </DialogDescription>
          </DialogHeader>
          <fieldset disabled={readOnly || saving} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field id={`${id}-status`} label="Status">
                <select
                  id={`${id}-status`}
                  value={draft.status}
                  onChange={(event) => set("status", event.target.value as AdTestRunStatus)}
                  className={selectClass}
                >
                  {AD_TEST_RUN_STATUS.map((status) => (
                    <option key={status}>{status}</option>
                  ))}
                </select>
              </Field>
              <Field id={`${id}-campaign`} label="Campaign">
                <Input
                  id={`${id}-campaign`}
                  value={draft.campaign}
                  onChange={(event) => set("campaign", event.target.value)}
                />
              </Field>
              <Field id={`${id}-adset`} label="Ad set">
                <Input
                  id={`${id}-adset`}
                  value={draft.ad_set}
                  onChange={(event) => set("ad_set", event.target.value)}
                />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field id={`${id}-start`} label="Start date">
                <MaskedInput
                  id={`${id}-start`}
                  value={draft.start_date}
                  onValueChange={(value) => set("start_date", value)}
                  mask={formatDateTyping}
                  caretAnchor="end"
                  inputMode="numeric"
                  placeholder="MM/DD/YYYY"
                  className="tabular-nums"
                />
              </Field>
              <Field id={`${id}-end`} label="End date">
                <MaskedInput
                  id={`${id}-end`}
                  value={draft.end_date}
                  onValueChange={(value) => set("end_date", value)}
                  mask={formatDateTyping}
                  caretAnchor="end"
                  inputMode="numeric"
                  placeholder="MM/DD/YYYY"
                  className="tabular-nums"
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {RUN_MONEY_FIELDS.map(([key, label]) => (
                <Field key={key} id={`${id}-${key}`} label={label}>
                  <NumberMaskInput
                    id={`${id}-${key}`}
                    format="money"
                    value={draft[key]}
                    onChange={(value) => set(key, value)}
                    placeholder="$0.00"
                  />
                </Field>
              ))}
              {RUN_COUNT_FIELDS.map(([key, label]) => (
                <Field key={key} id={`${id}-${key}`} label={label}>
                  <NumberMaskInput
                    id={`${id}-${key}`}
                    format="integer"
                    value={draft[key]}
                    onChange={(value) => set(key, value)}
                    placeholder="0"
                  />
                </Field>
              ))}
            </div>
            <Field id={`${id}-notes`} label="Notes">
              <Textarea
                id={`${id}-notes`}
                value={draft.notes}
                onChange={(event) => set("notes", event.target.value)}
                rows={2}
              />
            </Field>
          </fieldset>
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-muted-foreground">
              Ratios (from the saved totals)
            </p>
            <RunRatios run={run} />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2 sm:justify-between">
            {!readOnly ? (
              <Button
                type="button"
                variant="ghost"
                className="text-destructive"
                onClick={() => void remove()}
                disabled={saving}
              >
                Delete run
              </Button>
            ) : (
              <span />
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
                {readOnly ? "Close" : "Cancel"}
              </Button>
              {!readOnly && (
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving..." : "Save run"}
                </Button>
              )}
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
