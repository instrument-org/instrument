import { keyTitle } from "@/client/components/window/app-connection-words";
import { type RPCOutput } from "@/client/rpc/client";
import {
  type ConnectAppResult,
  splitWay,
} from "@instrument-org/workspace/client";
import { unique } from "radashi";

type Row = Extract<ConnectAppResult, { state: "asked" }>;

type ListedApp = RPCOutput["apps"]["list"]["apps"][number];

/**
 * What a card calls a further connection of an app the person has already, a
 * key or a direct connection: what it asks, its row among others, and the
 * line left once it is there. Undefined for a row about the app itself.
 */
export function furtherWords(
  row: Pick<Row, "kind" | "name" | "slug">,
  app: ListedApp | undefined,
): { added: string; ask: string; row: string } | undefined {
  if (splitWay(row.slug).way === undefined) {
    return undefined;
  }
  if (row.kind !== "key") {
    return {
      added: `Added a direct connection to ${row.name}`,
      ask: `Add a direct connection to ${row.name}`,
      row: `Direct connection to ${row.name}`,
    };
  }
  const key = `${row.name} ${app === undefined ? "key" : keyTitle(app, { isInSentence: true })}`;
  return { added: `Added your ${key}`, ask: `Add your ${key}`, row: key };
}

/** The apps some rows are about, each once, however many of its connections have a row. */
export function appNamesOf(rows: readonly { name: string }[]): string[] {
  return unique(rows.map(({ name }) => name));
}
