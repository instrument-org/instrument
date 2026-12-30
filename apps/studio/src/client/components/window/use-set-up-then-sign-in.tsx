import { type AppListItem as App } from "@instrument-org/workspace/client";
import { Button } from "@/client/components/ui/button";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { useMutation } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { useState } from "react";

import { ConnectControls } from "./connect-controls";
import { useWindow } from "./context";
import { SignInButton } from "./sign-in-button";
import { signInsDueAtom, toastOtherFolder } from "./use-connect-from-directory";
import { type SignInDestinationOrLink } from "./use-sign-in-landing";

/**
 * The button that signs in to a service, one nothing here is set up for yet
 * included: that press sets the app up, then starts the sign-in once the app
 * is here.
 */
export function useSetUpThenSignIn({
  app,
  entrySlug,
  failure,
  fix,
  kind,
  name,
  onNeedsAgent,
  slug,
}: {
  app: App | undefined;
  entrySlug: string;
  failure?: "failed" | "refused" | undefined;
  fix?: () => void;
  kind: "sign-in" | "web";
  name: string;
  /** For a service the directory cannot set up by itself. */
  onNeedsAgent?: () => void;
  slug: string;
}) {
  const { browser, openScreen } = useWindow();
  const [startsIn, setStartsIn] = useState<SignInDestinationOrLink>();
  // A Connect press elsewhere that set this app up and opened its page,
  // for the sign-in to start here as soon as the app is.
  const [signInsDue, setSignInsDue] = useAtom(signInsDueAtom);
  const due = signInsDue.get(slug);
  const settleDue = () => {
    setSignInsDue((current) => {
      if (!current.has(slug)) {
        return current;
      }
      const next = new Map(current);
      next.delete(slug);
      return next;
    });
  };
  const stop = () => {
    setStartsIn(undefined);
  };
  const setUp = useMutation(
    rpcClient.workspace.apps.setUp.mutationOptions({
      onError: (error) => {
        stop();
        toast.error(`Couldn’t set up ${name}`, { cause: error });
      },
      onSuccess: (result) => {
        if (result.kind === "agent") {
          stop();
          onNeedsAgent?.();
          return;
        }
        if (result.otherFolder) {
          toastOtherFolder(name);
        }
        if (result.slug !== slug) {
          // An app of the service already waiting here, or another
          // account's: its own page starts the sign-in this press asked for.
          if (startsIn !== undefined) {
            setSignInsDue((current) =>
              new Map(current).set(result.slug, startsIn),
            );
          }
          stop();
          openScreen(`/apps/${result.slug}`);
        }
      },
    }),
  );
  if (app !== undefined) {
    return {
      controls: (
        <ConnectControls
          failure={failure}
          {...(fix && { fix })}
          kind={kind}
          name={name}
          onStarted={() => {
            stop();
            settleDue();
          }}
          slug={slug}
          startsIn={startsIn ?? due}
        />
      ),
    };
  }
  const start = (where: SignInDestinationOrLink) => {
    setStartsIn(where);
    setUp.mutate({ slug: entrySlug });
  };
  const off = setUp.isPending || startsIn !== undefined;
  return {
    controls:
      kind === "web" ? (
        <Button
          className="min-w-24"
          disabled={off || !browser}
          onClick={() => {
            start("app");
          }}
          size="sm"
          variant="brand"
        >
          Sign in
        </Button>
      ) : (
        <SignInButton
          busy={off}
          canSignInHere={Boolean(browser)}
          onCancel={stop}
          onCopyLink={() => {
            start("link");
          }}
          onStart={start}
          variant="brand"
          waiting={false}
        />
      ),
  };
}
