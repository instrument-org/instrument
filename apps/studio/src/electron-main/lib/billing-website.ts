import { getAuthServerPort } from "@/electron-main/auth/state";
import { openExternal } from "@/electron-main/lib/open-external";
import { websitePageUrl } from "@/electron-main/platform-api/web-link";
import { app } from "electron";

/** The website's pages for choosing a plan and for the account's own. */
const WEBSITE_PAGES: Record<string, string> = {
  account: "/account",
  plans: "/welcome",
};

/** The billing page an agent-driven instance last held back; see `openBillingPage`. */
let heldBackPage: null | string = null;

/** The billing page an agent-driven instance held back instead of opening. */
export function heldBackBillingPageUrl() {
  return heldBackPage;
}

/**
 * Opens a page of the website's billing in the system browser. A dev
 * instance an agent drives (`studio-drive boot` sets STUDIO_DRIVE_PURPOSE)
 * keeps it instead, for the run to complete in a headless browser, so a run
 * never opens one on the machine it shares with a person.
 */
async function openBillingPage(url: string) {
  // An agent's instance keeps billing out of the person's browser; one booted
  // to be seen (`--visible`) has a person driving it, who means to pay.
  if (
    !app.isPackaged &&
    process.env.STUDIO_DRIVE_PURPOSE &&
    process.env.STUDIO_DRIVE_VISIBLE !== "1"
  ) {
    heldBackPage = url;
    return;
  }
  await openExternal(url);
}

/**
 * Opens `page` of the website (`plans`, `account`, or a path of the site) in
 * the system browser, signed in as this account, with `plan` leading when
 * given and the loopback's port for its Open Instrument button. Each call
 * makes a link of its own, since one signs the browser in only once.
 */
export async function openBillingWebsite({
  page,
  plan,
}: {
  page: string;
  plan?: string;
}) {
  const query = new URLSearchParams();
  const port = getAuthServerPort();
  if (port !== null) {
    query.set("port", String(port));
  }
  if (plan) {
    query.set("plan", plan);
  }
  const search = query.size > 0 ? `?${query.toString()}` : "";
  await openBillingPage(
    await websitePageUrl(`${WEBSITE_PAGES[page] ?? page}${search}`),
  );
}
