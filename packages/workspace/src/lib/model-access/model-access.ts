import type {
  AIGatewayEnv,
  AIGatewayModelURI,
  AIGatewayProviderConfig,
  ClaudeAccountUsage,
  GetProviderConfigs,
  ImageModelCache,
  ModelCache,
  ModelRoutes,
  ModelRouteTable,
  VideoModelCache,
} from "@instrument-org/ai-gateway";
import type { PlanSignInOpensIn } from "@instrument-org/shared";

import type { PlatformSearchRequest } from "../../schemas/web-search";
import type { KeyFileName, KeyFileRead } from "../../types";

/** Claude Code's sign-ins as main read them, as far as the workspace reads them. */
interface ClaudeAccountsRead {
  accounts: {
    id: string;
    kind: string;
    label: string;
    name?: string;
    plan?: string;
  }[];
  /** `not-installed` while there is no Claude Code here. */
  kind: string;
}

/**
 * The models this computer reaches: the connections and their credentials,
 * the accounts behind them, the models each lists, and which one is used
 * where no one names one.
 */
export interface ModelAccess {
  getAIProviderConfigs: GetProviderConfigs;
  /**
   * Every connection there is, the ones turned off in Settings too, for
   * what turns one off or on. Absent, `getAIProviderConfigs` stands in.
   */
  allAIProviderConfigs?: () => AIGatewayProviderConfig.Type[];
  /**
   * The model a new chat starts on, as Settings › Default model has it: what
   * a turn another computer asks of this one runs on when the ask names no
   * model. Absent, such a turn has none.
   */
  defaultModelURI?: () => Promise<AIGatewayModelURI.Type | undefined>;
  /**
   * The Instrument account's `state`, as the platform's billing status gives
   * it: `read` asks the platform now (`signed-out` with no account, undefined
   * with no answer in time), and `lastRead` answers what the last status
   * read for this sign-in said, with the plan's tier, undefined before one.
   * Absent, the account's state is never known.
   */
  accountState?: {
    lastRead(): { state: string; tier: string } | undefined;
    read(): Promise<string | undefined>;
  };
  /**
   * Who each account's connection is signed in to (`accountFingerprint`), by
   * the connection's id, the ones signed out or turned off too. Absent, none
   * is known.
   */
  accountFingerprints?: () => Readonly<Record<string, string>>;
  /**
   * The connections turned off in Settings, by id, which
   * `getAIProviderConfigs` leaves out. Absent, none is.
   */
  disabledProviderConfigIds?: () => ReadonlySet<string>;
  /**
   * This computer's key files, which main seals with the system's keyring
   * and the host reads and writes whole as JSON text, each by its name in
   * the machine folder's `keys/`. `read` answers `none` for no file and
   * `unreadable` for one that can't be unsealed, and fails for one it
   * couldn't read, which the host then asks for again; `write` answers
   * whether the file was written, which it isn't without a keyring, the
   * file then left as it was. `canSave` says whether there is a keyring to
   * seal with. Absent, nothing is kept across launches.
   */
  keyFiles?: {
    canSave(): Promise<boolean>;
    read(name: KeyFileName): Promise<KeyFileRead>;
    write(name: KeyFileName, json: string): Promise<{ saved: boolean }>;
  };
  /**
   * What a ChatGPT or Grok sign-in needs of main: the page opened where
   * `opensIn` says, the app's window brought to the front after a sign-in
   * in the person's own browser, the address ChatGPT's sign-in comes back
   * to on main's sign-in callback server (started if it isn't), and the
   * sign-in setup our platform serves now, as it answered (undefined when
   * it can't be reached in time).
   */
  planSignIns?: {
    chatGPTRedirectURI(): Promise<string>;
    focusApp(): void;
    openPage(page: {
      opensIn: PlanSignInOpensIn;
      provider: "chatgpt" | "grok";
      url: string;
    }): Promise<void>;
    setup(provider: "chatgpt" | "grok"): Promise<unknown>;
  };
  /**
   * Claude Code's sign-ins, which main reads by running it: `status` reads
   * them again (`force` even when read moments ago), `statusKnown` settles
   * once main's first read of them this launch has, whatever it found,
   * `isRead` says whether every sign-in has been read, before which an
   * account with no connection may be signed in all the same, and `usage`
   * runs Claude Code to read an account's usage windows, null when it isn't
   * signed in. What shows usage goes through the reading kept of it
   * (`claude-usage.ts`).
   */
  claudeAccount?: {
    isRead(): boolean;
    status(options: { force?: boolean }): Promise<ClaudeAccountsRead>;
    statusKnown(): Promise<void>;
    usage(accountId: string): Promise<ClaudeAccountUsage | null>;
  };
  /**
   * The image model every chat makes images with, as Settings › Image model
   * has it: a model on one connection. With none set, it sets the one
   * `firstImageModelURI` picks from the connections that make images, and
   * answers undefined only when none does (`mediaModelURIForUse`). Absent,
   * that pick is used and set nowhere.
   */
  imageModelURI?: () => Promise<AIGatewayModelURI.Type | undefined>;
  /**
   * Each connection's image models as last listed, for a list that can't be
   * read now (OpenRouter's catalog offline). Absent, such a model is tried
   * with no settings.
   */
  imageModelCache?: ImageModelCache;
  /**
   * The video model every chat makes videos with, as Settings › Video model
   * has it, set and picked as `imageModelURI` is.
   */
  videoModelURI?: () => Promise<AIGatewayModelURI.Type | undefined>;
  /** Each connection's video models as last listed, as `imageModelCache`. */
  videoModelCache?: VideoModelCache;
  /**
   * Who is signed in, for the agents to know whose work it is: the account's
   * email and, when the account gives one, name, or undefined while nobody is. Read when a session's
   * context is built rather than at boot, since a sign-in comes and goes;
   * absent altogether where there is no account to read (scripts, evals).
   */
  getUser?: () => Promise<undefined | { email: string; name?: string }>;
  /**
   * Replace a provider config's credential if it has already expired,
   * resolving once the replacement is in or the wait gave up. The model proxy
   * awaits it for the config a request names before reading the configs, so
   * a request made before a refresh timer fires (just after launch or a wake)
   * carries a credential the provider accepts. Absent where no credential
   * expires.
   */
  refreshExpiredCredentials?: AIGatewayEnv["Variables"]["refreshExpiredCredentials"];
  /**
   * Replace a provider config's credential the provider refused with a 401;
   * the model proxy sends the request once more when it answers true. Absent
   * where no credential can be replaced.
   */
  replaceRefusedCredential?: AIGatewayEnv["Variables"]["replaceRefusedCredential"];
  modelCache: ModelCache;
  /**
   * The connection this computer settled on for each model a chat names
   * through another computer's connection (`routeModel`). Absent, a model
   * is still routed, just worked out afresh each time.
   */
  modelRoutes?: ModelRoutes;
  /**
   * Where `modelRoutes` are kept between runs: the workspace's
   * `state.json` in its machine folder, which main writes with the rest of
   * that file. `read` answers them all, read once a run; `remember` keeps
   * one more.
   */
  storedModelRoutes?: {
    read(): Promise<ModelRouteTable>;
    remember(key: string, providerConfigId: string): void;
  };
  /**
   * What a web search through the platform is sent with, asked for each
   * search (`platformWebSearch`); undefined while no one is signed in to
   * Instrument.
   */
  platformSearchRequest?: () => Promise<PlatformSearchRequest | undefined>;
}
