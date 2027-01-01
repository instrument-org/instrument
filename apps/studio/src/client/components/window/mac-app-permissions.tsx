import { Button } from "@/client/components/ui/button";
import { Spinner } from "@/client/components/ui/spinner";
import { OpenedUnder } from "@/client/components/transcript/card-motion";
import { AccountsCard } from "@/client/components/window/app-page-parts";
import { privacyPaneForApp } from "@/client/lib/privacy-pane";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { type MacPermissions } from "@instrument-org/workspace/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";

/** How long the rows stay once the last one is allowed, so the person sees that it was. */
const ALLOWED_STAYS_MS = 1000;

/**
 * What macOS asks the person about for a Mac app's chats to use all of it, a
 * row each with where it stands, while one is missing or being asked: they
 * are asked for one after another once the app connects, and again from the
 * row of one that is missing. Nothing once all are allowed, and for an app
 * macOS asks about once or not at all, whose connection says it.
 */
export function MacAppPermissions({ slug }: { slug: string }) {
  const { data: permissions } = useQuery(
    rpcClient.workspace.apps.live.permissions.experimental_liveOptions({
      input: { slug },
    }),
  );
  const isMissing =
    permissions?.some(({ status }) => status !== "allowed") ?? false;
  const [stays, setStays] = useState(isMissing);
  if (isMissing && !stays) {
    setStays(true);
  }
  useEffect(() => {
    if (isMissing || !stays) {
      return;
    }
    const timer = setTimeout(() => {
      setStays(false);
    }, ALLOWED_STAYS_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isMissing, stays]);
  return (
    <OpenedUnder>
      {permissions && (isMissing || stays) ? (
        <PermissionRows permissions={permissions} slug={slug} />
      ) : null}
    </OpenedUnder>
  );
}

function PermissionRows({
  permissions,
  slug,
}: {
  permissions: MacPermissions;
  slug: string;
}) {
  const ask = useMutation(
    rpcClient.workspace.apps.askPermission.mutationOptions({
      onSuccess: ({ otherFolder }) => {
        if (otherFolder) {
          toast.error("Couldn’t allow access", {
            description:
              "Try again and press Allow without choosing another folder.",
          });
        }
      },
    }),
  );
  const systemSettings = useMutation(
    rpcClient.features.openPrivacySettings.mutationOptions(),
  );
  // One question at a time: the Mac's prompt for another would cover it.
  const isAsking = permissions.some(({ status }) => status === "asking");
  return (
    <section aria-label="Permissions">
      <AccountsCard>
        {permissions.map(({ allows, id, macosName, needs, status }) => {
          const askButton = (label: string) => (
            <Button
              aria-label={`${label}: ${allows}`}
              disabled={isAsking || ask.isPending}
              onClick={() => {
                ask.mutate({ id, slug });
              }}
              size="sm"
              variant="outline"
            >
              {label}
            </Button>
          );
          switch (status) {
            case "allowed": {
              return (
                <PermissionRow
                  end={<span className="text-muted-foreground">Allowed</span>}
                  key={id}
                  title={allows}
                />
              );
            }
            case "asking": {
              return (
                <PermissionRow
                  end={<Spinner className="size-4" />}
                  key={id}
                  // oxlint-disable-next-line studio/no-os-words -- a Mac app's page shows only on a Mac
                  line="Choose Allow in the window your Mac opened."
                  title={allows}
                />
              );
            }
            case "denied": {
              return (
                <PermissionRow
                  end={
                    <Button
                      // oxlint-disable-next-line studio/no-os-words -- a Mac app's page shows only on a Mac
                      aria-label={`Open System Settings: ${allows}`}
                      onClick={() => {
                        systemSettings.mutate({
                          pane:
                            needs === "control"
                              ? "Automation"
                              : privacyPaneForApp(macosName),
                        });
                      }}
                      size="sm"
                      variant="outline"
                    >
                      {/* oxlint-disable-next-line studio/no-os-words -- a Mac app's page shows only on a Mac */}
                      Open System Settings
                    </Button>
                  }
                  key={id}
                  line="Not allowed"
                  title={allows}
                />
              );
            }
            case "not-asked": {
              return (
                <PermissionRow
                  end={askButton("Allow")}
                  key={id}
                  line="Not allowed yet"
                  title={allows}
                />
              );
            }
            case "unknown": {
              return (
                <PermissionRow
                  end={askButton("Try again")}
                  key={id}
                  line="Couldn’t check"
                  title={allows}
                />
              );
            }
          }
        })}
      </AccountsCard>
    </section>
  );
}

/** One permission: what it allows, where it stands under that, and what there is to press. */
function PermissionRow({
  end,
  line,
  title,
}: {
  end: ReactNode;
  line?: string;
  title: string;
}) {
  return (
    <div className="flex min-h-12 items-center gap-3 px-5 py-2 text-sm">
      <div className="min-w-0 flex-1">
        <p>{title}</p>
        {line === undefined ? null : (
          <p className="text-[13px] leading-5 text-muted-foreground">{line}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center text-[13px]">{end}</div>
    </div>
  );
}
