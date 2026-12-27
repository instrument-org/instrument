import { AIGatewayProviderConfig } from "@instrument-org/ai-gateway/schemas";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { z } from "zod";

import { publisher } from "../../rpc/publisher";
import { type KeyFileRead, type WorkspaceConfig } from "../../types";
import { underWayUntilSettled } from "../writes-under-way";
import {
  chatGPTAccountPeople,
  chatGPTAccountProviderConfigs,
} from "./chatgpt-account";
import { grokAccountPeople, grokAccountProviderConfigs } from "./grok-account";
import { KEYS_NOT_READ, KEYS_NOT_WRITTEN } from "./key-store";

type KeyFiles = NonNullable<WorkspaceConfig["keyFiles"]>;

/** The key file the saved keys are in, by its name in the keys folder. */
const FILE = "providers";

/**
 * The file as it was read: the saved keys under `providers` (named so
 * before connections were called provider configs), and the connections
 * turned off without being removed under `disabled`, saved keys and
 * signed-in accounts alike. Everything else in it is kept as read.
 */
const FileSchema = z
  .object({
    disabled: z.array(z.unknown()).catch([]),
    providers: z.array(z.unknown()).catch([]),
  })
  .loose();

type ProvidersFile = z.output<typeof FileSchema>;

/** The connections as the host reads them from the file it last read or wrote. */
interface Connections {
  disabled: string[];
  file: ProvidersFile;
  keys: AIGatewayProviderConfig.Type[];
  /** The entries an older or newer build wrote that this one can't read, kept as they are. */
  unread: unknown[];
}

function connectionsOf(file: ProvidersFile): Connections {
  const keys: AIGatewayProviderConfig.Type[] = [];
  const unread: unknown[] = [];
  for (const entry of file.providers) {
    const parsed = AIGatewayProviderConfig.Schema.safeParse(entry);
    if (parsed.success) {
      keys.push(parsed.data);
    } else {
      unread.push(entry);
    }
  }
  const disabled = file.disabled.flatMap((id) => {
    const parsed = AIProviderConfigIdSchema.safeParse(id);
    return parsed.success ? [parsed.data] : [];
  });
  return { disabled, file, keys, unread };
}

const EMPTY = connectionsOf({ disabled: [], providers: [] });

let files: KeyFiles | undefined;
/** Why the file couldn't be read, when it couldn't, so nothing writes over it. */
let readFailed: unknown;
let reading: Promise<void> | undefined;
let current: Connections = EMPTY;
/** The last change asked for, saved or not, which the next one waits for. */
let writes: Promise<unknown> = Promise.resolve();

/**
 * Reads the saved keys and the connections turned off from main, which
 * unseals the file (`keyFiles`). A file that can't be unsealed reads as no
 * keys, as it did in main, and so does one that isn't JSON this build
 * reads; a save then writes over it, main keeping a copy of what it
 * couldn't unseal. A file main couldn't read at all also reads
 * as no keys, and is read again at the next use; until it can be, it is
 * never written over: a save then fails.
 */
export async function loadProviderConnections(
  keyFiles: KeyFiles | undefined,
): Promise<void> {
  files = keyFiles;
  readFailed = undefined;
  current = EMPTY;
  await readFile();
  if (readFailed !== undefined) {
    told();
  }
}

async function readFile(): Promise<void> {
  let read: KeyFileRead | undefined;
  try {
    read = await files?.read(FILE);
  } catch (error) {
    readFailed = error;
    return;
  }
  readFailed = undefined;
  if (read?.kind === "read") {
    try {
      current = connectionsOf(FileSchema.parse(JSON.parse(read.json)));
    } catch {
      // Unsealed but not JSON this build reads: as one that can't be unsealed.
    }
  }
  told();
}

/** Reads the file again after a read that failed, one read at a time. */
function readAgainAfterFailure() {
  if (readFailed !== undefined) {
    reading ??= readFile().finally(() => {
      reading = undefined;
    });
  }
}

/** The keys saved in Settings, each a connection, whether turned off or not. */
export function keyConnections(): AIGatewayProviderConfig.Type[] {
  readAgainAfterFailure();
  return current.keys;
}

/** The connections turned off in Settings, by id: saved keys and accounts alike. */
export function disabledConnectionIds(): ReadonlySet<string> {
  readAgainAfterFailure();
  return new Set(current.disabled);
}

/** What changes when the connections do: every model list, the default, and what main shows of them. */
function told() {
  publisher.publish("connections.changed", null);
  publisher.publish("models.changed", null);
  publisher.publish("defaultModel.changed", null);
}

/**
 * Changes the saved keys or the connections turned off: sealed by main, then
 * read by everything in the host, one change after another, each made to what
 * the one before it left. The entries and fields this build doesn't know are
 * written back as they were read. Answers whether main kept it on disk:
 * without a keyring it lasts until the app quits. Fails, in words a person
 * can read, where the file couldn't be read or written, and nothing changes.
 */
export function saveProviderConnections(
  change: (connections: {
    disabled: string[];
    keys: AIGatewayProviderConfig.Type[];
  }) => { disabled: string[]; keys: AIGatewayProviderConfig.Type[] },
): Promise<boolean> {
  if (readFailed !== undefined) {
    const cause = readFailed;
    readAgainAfterFailure();
    return Promise.reject(new Error(KEYS_NOT_READ, { cause }));
  }
  const saving = underWayUntilSettled(
    writes.then(async () => {
      const { disabled, keys } = change({
        disabled: current.disabled,
        keys: current.keys,
      });
      const file: ProvidersFile = {
        ...current.file,
        disabled,
        providers: [...keys, ...current.unread],
      };
      const { saved } = await writeFile(file);
      current = { disabled, file, keys, unread: current.unread };
      told();
      return saved;
    }),
  );
  writes = saving.catch(() => undefined);
  return saving;
}

async function writeFile(file: ProvidersFile): Promise<{ saved: boolean }> {
  try {
    return (await files?.write(FILE, JSON.stringify(file))) ?? { saved: false };
  } catch (error) {
    throw new Error(KEYS_NOT_WRITTEN, { cause: error });
  }
}

/** Turns a connection off without removing it, or back on. */
export function setConnectionEnabled(
  id: string,
  enabled: boolean,
): Promise<boolean> {
  return saveProviderConnections(({ disabled, keys }) => {
    const rest = disabled.filter((entry) => entry !== id);
    return { disabled: enabled ? rest : [...rest, id], keys };
  });
}

/** The ChatGPT and Grok accounts with a session, each a connection, whether turned off or not. */
export function accountConnections(): AIGatewayProviderConfig.Type[] {
  return [...chatGPTAccountProviderConfigs(), ...grokAccountProviderConfigs()];
}

/**
 * Tells main the connections the host keeps, without their keys or tokens,
 * the people the accounts name, and the connections turned off: now, and
 * after each change.
 */
export function tellMainConnections(
  note: WorkspaceConfig["noteConnections"],
): void {
  if (!note) {
    return;
  }
  const tell = () => {
    note({
      accounts: accountConnections().map(
        ({ apiKey: _token, ...connection }) => connection,
      ),
      disabled: current.disabled,
      keys: current.keys.map(({ apiKey: _key, ...connection }) => connection),
      people: [...chatGPTAccountPeople(), ...grokAccountPeople()],
    });
  };
  tell();
  publisher.subscribe("connections.changed", tell);
}
