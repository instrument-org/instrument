import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { CauseDetail, detailOf } from "@/client/lib/toast";

/**
 * What went wrong in the error's own words, beside a failure shown in place
 * rather than in a toast: only in developer mode, marked as such, the way an
 * error toast shows its `cause`.
 */
export function DeveloperCause({ cause }: { cause: unknown }) {
  const isDeveloperMode = useDeveloperMode();
  const detail = isDeveloperMode ? detailOf(cause) : undefined;
  return detail === undefined ? null : <CauseDetail detail={detail} />;
}
