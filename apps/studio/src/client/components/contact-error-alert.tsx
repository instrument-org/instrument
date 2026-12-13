import { openReportDialog } from "@/client/atoms/report-dialog";
import { feedbackReport } from "@/client/lib/problem-reports";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";

import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";

export function ContactErrorAlert({
  children,
  className,
  onRetry,
  title,
}: {
  children: React.ReactNode;
  className?: string;
  onRetry?: () => void;
  title: string;
}) {
  return (
    <Alert className={className} variant="destructive">
      <WarningCircleIcon weight="fill" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
      {/* Its buttons are a toast's action and cancel, under the words. */}
      <div className="col-start-2 mt-2.5 flex items-center gap-1.5">
        {onRetry && (
          <Button onClick={onRetry} size="xs" variant="secondary">
            Try again
          </Button>
        )}
        <Button
          onClick={() => {
            openReportDialog(
              feedbackReport({ surface: "error-alert", tag: "bug" }),
            );
          }}
          size="xs"
          variant="ghost-muted"
        >
          Contact support
        </Button>
      </div>
    </Alert>
  );
}
