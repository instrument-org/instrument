import { type ChatId } from "../../schemas/chat-id";
import {
  type BrowserConfig,
  parseBrowserTargetId,
  type WorkspaceAppsConfig,
} from "../../types";
import { type ModelAccess } from "../model-access/model-access";
import { splitWay } from "../apps/app-ways";
import { isSameRow } from "../apps/card-row";
import { otherAppsOfService, serviceOfApp } from "../apps/service-siblings";
import { loadApp } from "../apps/store";
import { pageOfTab } from "../tab-activity";
import { chatAskStates, thisDevice } from "./asks";
import { untilPageFinished } from "./watch-handed-page";

/**
 * The sign-ins watched in this run of the workspace's process, by card, app and tab. One stays
 * once its watch is over, since the window asks for it each time the tab's
 * bar is drawn, and a watch that ran out of looks would start over with more.
 */
const watched = new Set<string>();

/**
 * Whether the person has signed in on a web app's own site, for a chat's
 * sign-in card: resolves true once the site's page in `tab` shows it, and
 * false once the card's row is answered or skipped, or the looks run out
 * (`untilPageFinished`).
 *
 * False at once where no card of the chat's waits on the app, and for
 * another account of a service signed in to here: its site opens signed in,
 * as the account that is not the one asked for.
 */
export async function siteSignInFinished(
  {
    apps,
    browser,
    models,
  }: {
    apps: Pick<WorkspaceAppsConfig, "connections">;
    browser: BrowserConfig;
    models: ModelAccess;
  },
  { chatId, slug, tab }: { chatId: ChatId; slug: string; tab: string },
): Promise<boolean> {
  const targetId = pageOfTab(tab) ?? parseBrowserTargetId(tab);
  const loaded = await loadApp(slug);
  if (
    targetId === null ||
    !browser.pageStanding ||
    loaded.isErr() ||
    loaded.value.manifest.type !== "web"
  ) {
    return false;
  }
  const app = loaded.value;
  const card = await waitingCard(chatId, slug);
  if (
    card === undefined ||
    card.another ||
    (await isSecondAccount(apps, app))
  ) {
    return false;
  }
  const key = `${card.askId} ${slug} ${targetId}`;
  if (watched.has(key)) {
    return false;
  }
  watched.add(key);
  const isUp = async () =>
    (await waitingCard(chatId, slug))?.askId === card.askId;
  const isFinished = await untilPageFinished({
    asked: {
      reason: `So the assistant can work in ${app.name} for them.`,
      title: `Sign in to ${app.name}`,
    },
    browser,
    chatId,
    isUp,
    models,
    targetId,
  });
  return isFinished && (await isUp());
}

/** The chat's sign-in card up on this computer with the app's own sign-in still waited on. */
async function waitingCard(chatId: ChatId, slug: string) {
  for (const { ask, live } of await chatAskStates(chatId)) {
    if (!live || ask.kind !== "sign-in" || ask.device !== thisDevice()) {
      continue;
    }
    const row = ask.apps.find((each) => isSameRow(each, { slug }));
    if (row?.standing === "waiting") {
      return { another: row.another === true, askId: ask.id };
    }
  }
  return undefined;
}

/** Whether another app of the same service is connected on this computer. */
async function isSecondAccount(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  app: Parameters<typeof serviceOfApp>[0],
): Promise<boolean> {
  const service = serviceOfApp(app);
  if (service === undefined) {
    return false;
  }
  const others = await otherAppsOfService(splitWay(app.slug).app, service);
  const connections = await Promise.all(
    others.map(({ slug }) => apps.connections.get(slug)),
  );
  return connections.some((connection) => connection?.status === "connected");
}
