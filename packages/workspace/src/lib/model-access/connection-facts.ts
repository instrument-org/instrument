import {
  type AIGatewayProviderConfig,
  modelNameFromURI,
  readModelURI,
} from "@instrument-org/ai-gateway/electron";

import { type AccountPerson } from "../../types";
import { modelPicks } from "../settings/model-picks";
import {
  chatGPTAccountPeople,
  signedOutChatGPTAccounts,
} from "./chatgpt-account";
import { grokAccountPeople, signedOutGrokAccounts } from "./grok-account";
import {
  accountConnections,
  disabledConnectionIds,
  keyConnections,
} from "./provider-connections";

/** A connection without its key or token. */
type KeylessConnection = Omit<AIGatewayProviderConfig.Type, "apiKey">;

/**
 * The connections the workspace keeps, none with its key or token, for what
 * the app shows of them: setup, the model list a window shows first, and the
 * notices of accounts signed out.
 */
export interface ConnectionFacts {
  /** The ChatGPT and Grok accounts with a session. */
  accounts: KeylessConnection[];
  /** The connections turned off in Settings, by id. */
  disabled: string[];
  keys: KeylessConnection[];
  /**
   * The connection new chats run on, by id, whoever signs in to it, and the
   * name of the model. Absent with no default stored or followed.
   */
  newChatsRunOn?: { id: string; model?: string };
  /** In the order the accounts were first signed in to, ChatGPT's first. */
  people: AccountPerson[];
  /**
   * The ChatGPT and Grok accounts signed out without the person asking, each
   * with the name it has where there are several of its type.
   */
  signedOut: {
    id: string;
    label?: string;
    type: "chatgpt-account" | "grok-account";
  }[];
}

/** The connections as they stand now. */
export function connectionFacts(): ConnectionFacts {
  const newChatsRunOn = newChatsConnection();
  return {
    accounts: accountConnections().map(withoutKey),
    disabled: [...disabledConnectionIds()],
    keys: keyConnections().map(withoutKey),
    ...(newChatsRunOn && { newChatsRunOn }),
    people: [...chatGPTAccountPeople(), ...grokAccountPeople()],
    signedOut: [...signedOutChatGPTAccounts(), ...signedOutGrokAccounts()],
  };
}

function newChatsConnection(): ConnectionFacts["newChatsRunOn"] {
  const uri = modelPicks().inUse("chat-model")?.model;
  const id = uri && readModelURI(uri)?.providerConfigId;
  if (!id) {
    return undefined;
  }
  const model = modelNameFromURI(uri);
  return { id, ...(model && { model }) };
}

function withoutKey({
  apiKey: _key,
  ...connection
}: AIGatewayProviderConfig.Type): KeylessConnection {
  return connection;
}
