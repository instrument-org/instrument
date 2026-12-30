import { type WorkspaceAppsConfig } from "../../types";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { accountHere } from "./account";
import { type AppConnection } from "./connection";
import { type CardRowAsk } from "./card-row";
import { keyOrigins, sentAppKeys } from "./credential-origin";
import { type AppInfo, loadApp } from "./store";
import { grokPlanSignedIn } from "./x-site";
import { type ModelAccess } from "../model-access/model-access";

type SignInProgress = SessionMessageDataPart.SignInProgress;

/** An app with a row on a sign-in card. */
interface CardApp extends CardRowAsk {
  /** What the row was asked with of whose account it is (`SignInProgressSchema`), kept as it stood. */
  another?: true | undefined;
  name: string;
  /** Where the row stood when the card was last written, which the decline of a plan's row or an address's is kept in. */
  standing?: SignInProgress[number]["standing"];
  title?: string | undefined;
}

/** How an app's connection reads on its card's row. */
function standingOf(
  connection: AppConnection,
): SignInProgress[number]["standing"] {
  switch (connection.status) {
    case "connected":
    case "declined":
    case "failed": {
      return connection.status;
    }
    case "needs-approval":
    case "needs-key":
    case "needs-sign-in":
    case "needs-steps": {
      return "waiting";
    }
  }
}

/**
 * A row asking for the Grok plan: answered once a plan is signed in on this
 * computer, or once the user turned the row down, which the card itself
 * keeps. The app's own connection is its site's, which the row neither
 * asks for nor writes.
 */
function planStanding(
  models: Pick<ModelAccess, "getAIProviderConfigs">,
  row: CardApp,
): SignInProgress[number]["standing"] {
  if (grokPlanSignedIn(models)) {
    return "connected";
  }
  return row.standing === "declined" ? "declined" : "waiting";
}

/**
 * A row asking for an app's saved key to go to further addresses: answered
 * once it goes to each of them, or once the user turned the row down, which
 * the card itself keeps. The app's own connection neither answers it nor
 * hears of it. Undefined where the app has no key left to send.
 */
async function addressStanding(
  apps: Pick<WorkspaceAppsConfig, "getCredentials">,
  row: CardApp,
  hosts: string[],
  { manifest, slug }: AppInfo,
): Promise<SignInProgress[number]["standing"] | undefined> {
  if (
    manifest.type !== "api" ||
    (await sentAppKeys(apps, slug, manifest)).length === 0
  ) {
    return undefined;
  }
  const origins = await keyOrigins(apps, slug, manifest);
  if (hosts.every((host) => origins.includes(host))) {
    return "connected";
  }
  return row.standing === "declined" ? "declined" : "waiting";
}

/**
 * Every app on a card as its connection now stands (a plan's row as the plan
 * does, an address's as the key does), in the card's order. An
 * app, connection or key that is gone since the card asked has no row
 * left to answer, so it is left out; undefined when none is left.
 */
export async function signInProgress(
  card: CardApp[],
  {
    apps,
    models,
  }: {
    apps: Pick<WorkspaceAppsConfig, "connections" | "getCredentials">;
    models: Pick<ModelAccess, "getAIProviderConfigs">;
  },
): Promise<SignInProgress | undefined> {
  const rows = await Promise.all(
    card.map(async (row) => {
      const { hosts, plan, slug } = row;
      const [connection, loaded] = await Promise.all([
        apps.connections.get(slug),
        loadApp(slug),
      ]);
      if (loaded.isErr()) {
        return [];
      }
      if (plan !== undefined) {
        return [
          {
            name: loaded.value.name,
            plan,
            slug,
            standing: planStanding(models, row),
          },
        ];
      }
      if (connection === undefined) {
        return [];
      }
      if (hosts !== undefined) {
        const standing = await addressStanding(apps, row, hosts, loaded.value);
        return standing === undefined
          ? []
          : [{ hosts, name: loaded.value.name, slug, standing }];
      }
      const standing = standingOf(connection);
      const account =
        standing === "connected"
          ? accountHere(loaded.value, connection)
          : undefined;
      return [
        {
          ...(account === undefined ? {} : { account }),
          ...(row.another && { another: row.another }),
          name: loaded.value.name,
          slug,
          standing,
          ...(row.title !== undefined && { title: row.title }),
        },
      ];
    }),
  );
  const progress = rows.flat();
  return progress.length === 0 ? undefined : progress;
}
