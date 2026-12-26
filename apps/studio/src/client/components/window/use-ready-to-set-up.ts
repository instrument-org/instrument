import { useConnectedPlans } from "@/client/hooks/use-connected-plans";
import { planOfApp } from "@/client/lib/ai-apps";
import { rpcClient } from "@/client/rpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  pickedToSetUp,
  type ReadyService,
  readyToSetUp,
} from "./ready-to-set-up";

/** What the hooks here read of a workspace's app. */
type AppOfService = {
  connectedHere: boolean;
  connectedOn?: string[] | undefined;
  neverConnected?: boolean | undefined;
  service?: string | undefined;
  slug: string;
  status: string;
};

/**
 * The directory's services the workspace has an app of that is connected on
 * another of its computers (`connectedOn`, which main decides) and not on
 * this one, with that app and the computers, in the workspace's order. A
 * service with an app connected here is the person's already.
 */
function connectedElsewhere<T extends { slug: string }>(
  apps: readonly AppOfService[],
  listed: readonly T[],
): { app: string; connectedOn: string[]; entry: T }[] {
  const isConnectedHere = (service: string) =>
    apps.some((app) => app.service === service && app.connectedHere);
  return apps.flatMap((app) => {
    const entry = listed.find((candidate) => candidate.slug === app.service);
    return entry === undefined ||
      app.connectedOn === undefined ||
      app.connectedOn.length === 0 ||
      app.connectedHere ||
      app.status === "declined" ||
      isConnectedHere(entry.slug)
      ? []
      : [{ app: app.slug, connectedOn: app.connectedOn, entry }];
  });
}

/**
 * The directory's services the person uses in the in-app browser and has not
 * set up, most recently used first; undefined until the browser has answered.
 */
function useFromBrowser<T extends { slug: string }>(
  listed: readonly T[],
  mineOf: (entry: T) => readonly unknown[],
): T[] | undefined {
  const used = useQuery(rpcClient.apps.fromBrowser.queryOptions());
  if (used.isError) {
    return [];
  }
  return used.data?.flatMap(({ slug }) => {
    const entry = listed.find((candidate) => candidate.slug === slug);
    return entry === undefined || mineOf(entry).length > 0 ? [] : [entry];
  });
}

/**
 * The directory's services whose app for macOS is installed here and that
 * are not set up, most used first, each with that app's icon where it has
 * one; undefined until Launch Services has answered, empty off macOS.
 */
export function useOnThisMac<T extends { slug: string }>(
  listed: readonly T[],
  mineOf: (entry: T) => readonly unknown[],
): { entry: T; icon: string | undefined }[] | undefined {
  const installed = useQuery(
    rpcClient.apps.onThisMac.queryOptions({
      staleTime: Number.POSITIVE_INFINITY,
    }),
  );
  if (installed.isError) {
    return [];
  }
  return installed.data?.flatMap(({ icon, slug }) => {
    const entry = listed.find((candidate) => candidate.slug === slug);
    return entry === undefined || mineOf(entry).length > 0
      ? []
      : [{ entry, icon }];
  });
}

/**
 * The services ready to set up (`readyToSetUp`): connected on another
 * computer, picked in setup, installed on this computer or used in this
 * browser, less the ones whose row the
 * person closed on the Apps page. Closing one found here takes it off at
 * once and tells main, which keeps it away for good on this computer;
 * closing one picked in setup only takes it off the To set up list.
 */
export function useReadyToSetUp<T extends { slug: string }>({
  apps,
  isRead,
  listed,
  mineOf,
  toSetUp,
}: {
  apps: readonly AppOfService[] | undefined;
  /** The workspace's apps and the directory are both read. */
  isRead: boolean;
  listed: readonly T[];
  mineOf: (entry: T) => readonly unknown[];
  /** The To set up list, the services picked in setup. */
  toSetUp: readonly string[] | undefined;
}) {
  // Both are asked as the page opens, and the slower one (Launch Services
  // and each app's icon) sets when the list shows.
  const fromBrowser = useFromBrowser(listed, mineOf);
  const onThisComputer = useOnThisMac(listed, mineOf);
  const queryClient = useQueryClient();
  const closedOptions = rpcClient.apps.readyToSetUpClosed.queryOptions();
  const closed = useQuery(closedOptions).data;
  const closeRow = useMutation(
    rpcClient.apps.closeReadyToSetUp.mutationOptions(),
  );
  const dropPick = useMutation(rpcClient.apps.dropToSetUp.mutationOptions());
  // An AI whose plan is connected is the person's already, as the side
  // panel lists it (`useOwnApps`), so it is not offered here.
  const plans = useConnectedPlans();
  const isOwnPlan = ({ entry }: ReadyService<T>) => {
    const plan = planOfApp(entry);
    return plan !== undefined && plans?.[plan] === true;
  };
  const picked = pickedToSetUp({
    apps: apps ?? [],
    listed,
    toSetUp: toSetUp ?? [],
  });
  return {
    close: (service: string) => {
      if (picked.some((entry) => entry.slug === service)) {
        dropPick.mutate({ service });
        return;
      }
      queryClient.setQueryData(closedOptions.queryKey, (was) => [
        ...(was ?? []),
        service,
      ]);
      closeRow.mutate({ service });
    },
    // Undefined until every place has answered, so the list shows once,
    // whole, in its final order: no service already here or closed shows
    // on its way out, and no row arrives after the rest.
    ready:
      !isRead ||
      closed === undefined ||
      fromBrowser === undefined ||
      onThisComputer === undefined
        ? undefined
        : readyToSetUp({
            closed,
            connectedElsewhere: connectedElsewhere(apps ?? [], listed),
            fromBrowser,
            onThisComputer,
            picked,
          }).filter((service) => !isOwnPlan(service)),
  };
}
