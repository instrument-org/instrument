import { rpcClient, type RPCInput } from "@/client/rpc/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { atom, useAtomValue, useSetAtom } from "jotai";

/** One dismissal: when, and what it was about where the key alone does not say. */
export type Dismissal =
  RPCInput["workspace"]["dismissals"]["set"]["dismissals"][string];

/**
 * Dismissals this window wrote and may not have read back yet, laid over
 * the store's so a dismissed note goes the moment it is dismissed.
 */
const writtenHereAtom = atom<Record<string, Dismissal>>({});

/**
 * What the person dismissed, declined or was already shown, kept in the
 * workspace's synced `dismissals` store so it holds on every computer that
 * shares the workspace (`packages/workspace/src/lib/dismissals.ts`).
 *
 * `dismissals` is undefined until the store is read: anything that shows
 * until it is dismissed waits for it, so it never shows for a moment on a
 * computer where it was dismissed elsewhere. Keys are `dismissalKey`'s
 * (`dismissal-keys.ts`), one kind per thing shown.
 */
export function useDismissals() {
  const { data } = useQuery(
    rpcClient.workspace.dismissals.live.list.experimental_liveOptions(),
  );
  const writtenHere = useAtomValue(writtenHereAtom);
  const dismiss = useDismiss();
  return {
    dismiss,
    dismissals: data === undefined ? undefined : { ...data, ...writtenHere },
  };
}

/**
 * Writes a dismissal, for whoever only writes one: it reads none, so a
 * dismissal written anywhere draws nothing of its caller again.
 */
export function useDismiss() {
  const setWrittenHere = useSetAtom(writtenHereAtom);
  const { mutate } = useMutation(
    rpcClient.workspace.dismissals.set.mutationOptions(),
  );
  return (key: string, about?: string) => {
    const dismissal = {
      at: Date.now(),
      ...(about === undefined ? {} : { about }),
    };
    setWrittenHere((was) => ({ ...was, [key]: dismissal }));
    mutate({ dismissals: { [key]: dismissal } });
  };
}
