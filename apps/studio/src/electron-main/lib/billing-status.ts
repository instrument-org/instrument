import {
  lastHostedRefusalAt,
  recordHostedFeatures,
  setHostedFeaturesReader,
} from "@/electron-main/lib/hosted-features";
import { recordHostedLimits } from "@/electron-main/lib/hosted-limiter";
import { fetchNotices } from "@/electron-main/lib/notices";
import { platformApiRpcClient } from "@/electron-main/platform-api/client";
import { getToken } from "@/electron-main/platform-api/utils";
import { publisher } from "@/electron-main/rpc/publisher";

export type BillingStatus = Awaited<
  ReturnType<typeof platformApiRpcClient.billing.status.call>
>;

let underWay:
  | {
      read: Promise<BillingStatus>;
      startedAt: number;
      token: ReturnType<typeof getToken>;
    }
  | undefined;

/** The last read's account, to notice the read that changes it. */
let last: { standing: string; token: ReturnType<typeof getToken> } | undefined;

/** The last status read's account trouble, to notice the read that brings it on. */
let lastTrouble: string | undefined;

const listeners = new Set<(status: BillingStatus) => void>();

/** Calls `listener` with every status read, whoever asked for it. */
export function onBillingStatus(listener: (status: BillingStatus) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * What the account's plan, trial and usage stand at. The API answers about
 * ten reads a minute per person, so asking while a read is on its way joins
 * it, except one sent before the platform last refused a request, which
 * describes the account as it was before that.
 *
 * A read that finds the account's plan or state changed is sent to every window
 * (`billing.status-changed`), and one that finds a payment failed or a trial
 * over, where the last one didn't, asks for the notices at once: the service
 * sends the account notice for it, and otherwise Help would only hear at its
 * next poll, hours away.
 */
export function readBillingStatus(): Promise<BillingStatus> {
  const token = getToken();
  if (
    underWay &&
    underWay.token === token &&
    underWay.startedAt >= lastHostedRefusalAt()
  ) {
    return underWay.read;
  }
  const entry = {
    read: read(token).finally(() => {
      if (underWay === entry) {
        underWay = undefined;
      }
    }),
    startedAt: Date.now(),
    token,
  };
  underWay = entry;
  return entry.read;
}

async function read(token: ReturnType<typeof getToken>) {
  const status = await platformApiRpcClient.billing.status.call();
  recordHostedFeatures(status.features, status.account);
  recordHostedLimits(status.limits);
  const { planName, state, tier } = status.account;
  const trouble =
    state === "payment-failed" || state === "trial-ended" ? state : undefined;
  if (trouble && trouble !== lastTrouble) {
    void fetchNotices();
  }
  lastTrouble = trouble;
  // Another account signed in, or this one out, while it was read.
  if (getToken() !== token) {
    return status;
  }
  const standing = JSON.stringify([tier, state, planName, status.plan]);
  if (last && last.token === token && last.standing !== standing) {
    publisher.publish("billing.status-changed", status);
  }
  last = { standing, token };
  for (const listener of listeners) {
    listener(status);
  }
  return status;
}

setHostedFeaturesReader(readBillingStatus);
