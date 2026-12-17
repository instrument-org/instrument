import { toast } from "@/client/lib/toast";
import { rpcClient, type RPCInput } from "@/client/rpc/client";

/**
 * The website's billing pages, opened in the person's browser and signed in
 * as them (`billing.openWebsite`). Choosing, buying and changing a plan all
 * happen there; the app reads the result back from the billing status.
 */
async function openWebsite(input: RPCInput["billing"]["openWebsite"]) {
  try {
    return await rpcClient.billing.openWebsite.call(input);
  } catch (error) {
    couldNotOpen(error);
    return undefined;
  }
}

function couldNotOpen(error: unknown) {
  toast.error("Couldn’t open the website", { cause: error });
}

/** What Continue goes on with once the trip `id` ends in a plan or trial. */
let next: undefined | { id: number; onContinue: () => void };

/**
 * Where a plan is chosen or a trial started, with `plan` leading when given.
 * The window then waits on the website in its dialog (`WebsiteWaitModal`),
 * whose Continue, once the plan lands, calls `onContinue`.
 */
export function openPlans(
  plan?: string,
  {
    isTrial = false,
    onContinue,
  }: {
    /** The button was for starting the free trial, which the wait then names. */
    isTrial?: boolean;
    onContinue?: () => void;
  } = {},
) {
  void openWebsite({
    page: "plans",
    ...(plan && { plan }),
    ...(isTrial && { trial: true }),
  }).then((trip) => {
    next = trip && onContinue ? { id: trip.id, onContinue } : undefined;
  });
}

/** Continue was pressed on the trip `id`: goes on with what started it. */
export function continueAfterWebsite(id: number) {
  const { onContinue } = next?.id === id ? next : {};
  next = undefined;
  onContinue?.();
}

/** Opens the page the window waits on in the browser once more. */
export function openWebsiteAgain() {
  rpcClient.auth.openWebsiteAgain.call().catch(couldNotOpen);
}

/**
 * A page of the website the platform named for a next step this build does
 * not know, with `plan` leading when given.
 */
export function openWebsitePage(page: string, plan?: string) {
  void openWebsite({ page, ...(plan && { plan }) });
}

/** The account's own page: its plan, changing or resuming it, and billing. */
export function openAccount() {
  void openWebsite({ page: "account" });
}
