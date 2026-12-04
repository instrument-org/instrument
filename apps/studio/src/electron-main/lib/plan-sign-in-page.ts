import { rememberSignInLink } from "@/electron-main/lib/sign-in-links";
import { publisher } from "@/electron-main/rpc/publisher";
import { type ConnectProvider } from "@/shared/connect-outcome";
import { clipboard, shell } from "electron";
import { z } from "zod";

/**
 * Where a plan's sign-in page opens: a tab of the window that asked, the
 * person's own browser, or no page at all, its link copied for them to open
 * in whichever browser or profile they sign in with.
 */
export const PlanSignInOpensInSchema = z
  .enum(["app", "external", "link"])
  .default("external");

export type PlanSignInOpensIn = z.output<typeof PlanSignInOpensInSchema>;

/**
 * Opens a plan's sign-in page. For the app, the window that started the
 * sign-in hears the address and opens it in a tab, since only it knows where;
 * for a link, the address goes on the clipboard. No way logs the address,
 * which carries the sign-in's own state.
 */
export async function openPlanSignInPage({
  opensIn,
  provider,
  url,
}: {
  opensIn: PlanSignInOpensIn;
  provider: Exclude<ConnectProvider, "instrument">;
  url: string;
}) {
  rememberSignInLink(provider, url);
  if (opensIn === "app") {
    publisher.publish("plan-sign-in.page", { provider, url });
    return;
  }
  if (opensIn === "link") {
    await clipboard.writeText(url);
    return;
  }
  await shell.openExternal(url);
}
