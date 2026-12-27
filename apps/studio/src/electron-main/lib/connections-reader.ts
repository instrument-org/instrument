import { publisher } from "@/electron-main/rpc/publisher";
import {
  CHATGPT_ACCOUNT_PROVIDER_CONFIG,
  GROK_ACCOUNT_PROVIDER_CONFIG,
} from "@instrument-org/shared";
import { isEqual } from "radashi";

import { type KnownFacts } from "./agent-facts";
import { type AgentReader } from "./follow-agent";
import { noteSignedOut } from "./notices";

let last: KnownFacts["connections"];

/**
 * Takes the connections the workspace keeps, each time they are others than
 * it last told: records the ChatGPT and Grok accounts signed out, for their
 * notices, and has what shows the connections read them again
 * (`hostConnections`).
 */
export const connectionsReader: AgentReader = {
  facts: ({ connections }) => {
    if (!connections || isEqual(connections, last)) {
      return;
    }
    const isAnotherDefault = !isEqual(
      connections.newChatsRunOn,
      last?.newChatsRunOn,
    );
    last = connections;
    for (const { type } of [
      CHATGPT_ACCOUNT_PROVIDER_CONFIG,
      GROK_ACCOUNT_PROVIDER_CONFIG,
    ]) {
      noteSignedOut(
        type,
        connections.signedOut.filter((account) => account.type === type),
      );
    }
    publisher.publish("provider-config.updated", null);
    if (isAnotherDefault) {
      publisher.publish("notices.updated", null);
    }
  },
  what: "the connections",
};
