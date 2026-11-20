import { Button } from "@/components/ui/button";

export function QueryFeedback({
  error,
  loadingLabel,
  errorLabel,
  onRetry,
  retrying = false,
}: {
  error: boolean;
  loadingLabel: string;
  errorLabel: string;
  onRetry: () => void;
  retrying?: boolean;
}) {
  if (!error)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {loadingLabel}
      </p>
    );

  return (
    <div
      role="alert"
      className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4"
    >
      <p className="text-sm text-destructive">{errorLabel}</p>
      <Button type="button" size="sm" variant="outline" disabled={retrying} onClick={onRetry}>
        {retrying ? "Retrying..." : "Try again"}
      </Button>
    </div>
  );
}
