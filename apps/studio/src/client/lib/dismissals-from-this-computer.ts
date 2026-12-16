import { dismissalKey } from "@/client/lib/dismissal-keys";
import { type Dismissal, useDismissals } from "@/client/lib/dismissals";
import { keptAtom } from "@/client/lib/kept-state";
import { rpcClient } from "@/client/rpc/client";
import { useMutation } from "@tanstack/react-query";
import { useStore } from "jotai";
import { RESET } from "jotai/utils";
import { useEffect, useRef } from "react";
import { z } from "zod";

/*
 * Where builds before the synced `dismissals` store kept dismissals, on this
 * computer alone. Read once, moved into the store, and cleared.
 */
const record = <T extends z.ZodType>(value: T) => {
  const schema = z.record(z.string(), value);
  return (stored: unknown, initial: z.output<typeof schema>) => {
    const parsed = schema.safeParse(stored);
    return parsed.success ? parsed.data : initial;
  };
};
const declinedOffersAtom = keptAtom(
  "view",
  "project-offers-declined.v1",
  {},
  record(z.string()),
);
const billingNotesAtom = keptAtom(
  "layout",
  "billing-notes-dismissed.v1",
  {},
  record(z.number()),
);
const usageWarningAtom = keptAtom<null | string>(
  "layout",
  "billing-usage-warning-dismissed.v1",
  null,
);
const accountStopsAtom = keptAtom(
  "layout",
  "account-stops-announced.v1",
  {},
  record(z.number()),
);
const MODEL_OFFERS_STORAGE_KEY = "studio.dismissed-model-offers.v1";

function storedModelOffers(): string[] {
  try {
    const parsed = z
      .string()
      .array()
      .safeParse(
        JSON.parse(localStorage.getItem(MODEL_OFFERS_STORAGE_KEY) ?? "[]"),
      );
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

/**
 * Moves the dismissals an earlier build kept on this computer into the
 * synced store, once the store is read, and clears them here. A key the
 * store already has keeps the store's. Each window runs it; a second run
 * finds nothing left to move.
 */
export function useMoveDismissalsFromThisComputer() {
  const store = useStore();
  const { dismissals } = useDismissals();
  const { mutate } = useMutation(
    rpcClient.workspace.dismissals.set.mutationOptions(),
  );
  const isDone = useRef(false);
  useEffect(() => {
    if (dismissals === undefined || isDone.current) {
      return;
    }
    isDone.current = true;
    const now = Date.now();
    const usageWarning = store.get(usageWarningAtom);
    const found: Record<string, Dismissal> = {
      ...Object.fromEntries(
        Object.entries(store.get(declinedOffersAtom)).map(([chat, project]) => [
          dismissalKey.projectOffer(chat),
          { about: project, at: now },
        ]),
      ),
      ...Object.fromEntries(
        Object.entries(store.get(billingNotesAtom)).map(([note, at]) => [
          dismissalKey.billingNote(note),
          { at },
        ]),
      ),
      ...(usageWarning === null
        ? {}
        : { [dismissalKey.usageWarning]: { about: usageWarning, at: now } }),
      ...Object.fromEntries(
        Object.entries(store.get(accountStopsAtom)).map(([stop, at]) => [
          dismissalKey.accountStop(stop),
          { at },
        ]),
      ),
      ...Object.fromEntries(
        storedModelOffers().map((offer) => [
          dismissalKey.modelOffer(offer),
          { at: now },
        ]),
      ),
    };
    const clear = () => {
      store.set(declinedOffersAtom, RESET);
      store.set(billingNotesAtom, RESET);
      store.set(usageWarningAtom, RESET);
      store.set(accountStopsAtom, RESET);
      try {
        localStorage.removeItem(MODEL_OFFERS_STORAGE_KEY);
      } catch {
        // Storage this window cannot reach has nothing to clear.
      }
    };
    if (Object.keys(found).length === 0) {
      return;
    }
    const moved = Object.fromEntries(
      Object.entries(found).filter(([key]) => dismissals[key] === undefined),
    );
    if (Object.keys(moved).length === 0) {
      clear();
      return;
    }
    mutate({ dismissals: moved }, { onSuccess: clear });
  }, [dismissals, mutate, store]);
}
