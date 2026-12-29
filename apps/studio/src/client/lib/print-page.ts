import { toast } from "@/client/lib/toast";
import { mainClient } from "@/client/rpc/main-client";

/**
 * The system's print dialog for a tab's page, by its contents id. Main runs
 * it, on the Mac outside the app's process, since Chromium's own stops every
 * window until it closes.
 */
export function printPage(webContentsId: number) {
  mainClient.browser.page.print
    .call({ webContentsId })
    .catch((error: unknown) => {
      toast.error("Couldn’t print the page", { cause: error });
    });
}
