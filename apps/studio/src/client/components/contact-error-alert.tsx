import {
  type FeedbackWriteup,
  openReportDialog,
} from "@/client/atoms/report-dialog";
import { feedbackReport } from "@/client/lib/problem-reports";

import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";

export function ContactErrorAlert({
  children,
  className,
  onRetry,
  title,
  writeup,
}: {
  children: React.ReactNode;
  className?: string;
  onRetry?: () => void;
  title: string;
  /** What Contact support's feedback goes with: what failed, and the error. */
  writeup: FeedbackWriteup;
}) {
  return (
    <Alert className={className} variant="destructive">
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
              feedbackReport({ surface: "error-alert", tag: "bug", writeup }),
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
