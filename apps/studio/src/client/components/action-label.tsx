import { type ModelAction } from "@/client/lib/model-status";

import { Delayed } from "./ui/delayed";
import { Spinner } from "./ui/spinner";

/** The words of a model action's button: a retry under way says so once it has taken a moment. */
export function ActionLabel({ action }: { action: ModelAction }) {
  return action.kind === "retry" && action.isBusy ? (
    <Delayed placeholder={action.label}>
      <Spinner className="size-3.5" delay={0} />
      Trying again…
    </Delayed>
  ) : (
    action.label
  );
}
