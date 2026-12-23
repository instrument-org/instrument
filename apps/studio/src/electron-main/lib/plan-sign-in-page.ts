import { rememberSignInLink } from "@/electron-main/lib/sign-in-links";
import { publisher } from "@/electron-main/rpc/publisher";
import { type ConnectProvider } from "@instrument-org/shared";
import { type PlanSignInOpensIn } from "@instrument-org/shared";
import { clipboard, shell } from "electron";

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
