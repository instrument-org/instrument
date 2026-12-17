import { Button } from "@/client/components/ui/button";
import { WebsiteWaitRow } from "@/client/components/website-wait-row";
import { openWebsiteAgain } from "@/client/lib/billing-website";
import { type websiteWaitCopy } from "@/client/lib/website-wait-copy";

/**
 * What a setup page shows under its title while the browser has Google's
 * sign-in or the website's plans: the app-wide dialog's wait and buttons, on
 * the page itself.
 */
export function SetupWebsiteWait({
  onCancel,
  wait,
}: {
  onCancel: () => void;
  wait: ReturnType<typeof websiteWaitCopy>;
}) {
  return (
    <div className="mt-6 flex flex-col items-center gap-6">
      {wait.waiting && <WebsiteWaitRow>{wait.waiting}</WebsiteWaitRow>}
      <div className="flex gap-2">
        <Button onClick={openWebsiteAgain}>Open the page again</Button>
        <Button onClick={onCancel} variant="ghost-muted">
          Cancel
        </Button>
      </div>
    </div>
  );
}
