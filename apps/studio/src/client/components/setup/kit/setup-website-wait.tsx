import { Button } from "@/client/components/ui/button";
import { WebsiteWaitRow } from "@/client/components/website-wait-row";
import { openWebsiteAgain } from "@/client/lib/billing-website";
import { type websiteWaitCopy } from "@/client/lib/website-wait-copy";

/**
 * What a setup page shows under its title while the browser has Google's
 * sign-in or the website's plans: the app-wide dialog's wait and buttons, on
 * the page itself, as wide as the page's own buttons.
 */
export function SetupWebsiteWait({
  onCancel,
  wait,
}: {
  onCancel: () => void;
  wait: ReturnType<typeof websiteWaitCopy>;
}) {
  return (
    <div className="mt-6 flex w-95 max-w-full flex-col items-center">
      {wait.waiting && <WebsiteWaitRow>{wait.waiting}</WebsiteWaitRow>}
      <Button className="mt-6 h-10 w-full text-base" onClick={openWebsiteAgain}>
        {/* copy: neil */}
        Reopen the page
      </Button>
      <Button
        className="mt-1.5 h-9 px-5"
        onClick={onCancel}
        variant="ghost-muted"
      >
        Cancel
      </Button>
    </div>
  );
}
