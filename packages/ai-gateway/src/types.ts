import { type CaptureExceptionFunction } from "@instrument-org/shared";

import { type AIGatewayProviderConfig } from "./schemas/provider-config";

export interface AIGatewayEnv {
  Variables: {
    captureException: CaptureExceptionFunction;
    clientInfo: ClientInfo;
    getAIProviderConfigs: GetProviderConfigs;
    /**
     * Whether a provider's refusal says the plan or balance is spent, which
     * no wait ends; without it, none is taken to.
     */
    isSpent?: (response: { body: string; status: number }) => boolean;
    /**
     * Told that the session's request to our own platform is waiting its turn
     * to be sent; what it returns is called once it is about to be.
     */
    joinHostedLine?: (sessionId: string) => () => void;
    /** Told about each request our own platform refused; see `PlatformRefusal`. */
    reportPlatformRefusal?: ReportPlatformRefusal;
    /**
     * Replace the named config's credential if it has already expired,
     * resolving once the replacement is in or the wait gave up, with whether
     * it had expired. Awaited before the configs are read, so a request made
     * before a refresh timer fires carries a credential the provider accepts.
     */
    refreshExpiredCredentials?: (providerConfigId: string) => Promise<boolean>;
    /**
     * Replace the named config's credential after the provider refused
     * `refusedKey` with a 401, resolving whether the config now holds a
     * different one, which the request is sent once more with.
     */
    replaceRefusedCredential?: (
      providerConfigId: string,
      refusedKey: string,
    ) => Promise<boolean>;
  };
}

// Non-identifying desktop-client metadata the host injects at mount time. Only
// forwarded to our own provider (see set-client-headers), never to third-party
// providers reached with a user-supplied key.
export interface ClientInfo {
  clientArch: string;
  clientName: string;
  clientPlatform: string;
  clientVersion: string;
}

export type GetProviderConfigs = () => AIGatewayProviderConfig.Type[];

/**
 * A hosted request our own platform refused before running it: no plan (402
 * `subscription-required`), a spent window (429 `usage-limit-exceeded`, with
 * `Retry-After` until it resets), or the usage meter out of reach (503
 * `meter-unavailable`). Keyed by the body's `error.code`, since a 429 can
 * also be a refusal the request waits out (`connection-pace.ts`).
 */
export interface PlatformRefusal {
  at: number;
  code: string;
  message?: string;
  path: string;
  /** The body's `error` fields beyond code and message (`reason`, `window`, `resetsAt`). */
  details: Record<string, unknown>;
  /** Seconds, from the `Retry-After` header. */
  retryAfterSeconds?: number;
  status: number;
}

export type ReportPlatformRefusal = (refusal: PlatformRefusal) => void;
