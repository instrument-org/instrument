import { displayLocale } from "@/client/lib/display-locale";
import { AppLead } from "@/client/components/toast-leads";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { dismissalKey } from "@/client/lib/dismissal-keys";
import { useDismissals } from "@/client/lib/dismissals";
import { toast } from "@/client/lib/toast";
import { isMacOS } from "@/client/lib/utils";
import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { GlobeIcon } from "@phosphor-icons/react/Globe";
import { XIcon } from "@phosphor-icons/react/X";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

type Profile = NonNullable<
  NonNullable<RPCOutput["browserImport"]["offer"]>["profiles"]
>[number];

/**
 * The start page's offer to bring bookmarks over from the browser the
 * person used before: the default browser where Instrument reads its files,
 * else Chrome, else another installed one (main picks).
 * Import imports the browser's one profile with bookmarks, or opens a menu
 * of them where it has several; where macOS guards the browser's folder the
 * Open panel comes first, the first time. The row stays until every profile with bookmarks is in, or
 * the person closes it, which holds on every computer.
 */
export function BrowserImportRow() {
  const queryClient = useQueryClient();
  const offerOptions = rpcClient.browserImport.offer.queryOptions();
  const { data: offer } = useQuery(offerOptions);
  const { dismiss, dismissals } = useDismissals();
  const [menuProfiles, setMenuProfiles] = useState<null | Profile[]>(null);
  const { isPending: isOpening, mutateAsync: openBrowser } = useMutation(
    rpcClient.browserImport.open.mutationOptions(),
  );
  const { isPending: isImporting, mutate: importProfile } = useMutation(
    rpcClient.browserImport.import.mutationOptions(),
  );
  if (
    !offer ||
    dismissals === undefined ||
    dismissals[dismissalKey.browserImport] !== undefined ||
    offer.profiles?.every(
      (profile) => profile.bookmarks === 0 || profile.imported,
    )
  ) {
    return null;
  }
  const { browser } = offer;
  const lead = (
    <AppLead icon={browser.iconUrl ?? undefined} name={browser.name} />
  );
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: offerOptions.queryKey });
  const importOne = (profile: Profile) => {
    importProfile(
      { browser: browser.id, profile: profile.dir },
      {
        onError: (error) => {
          toast.error(`Couldn’t import bookmarks from ${browser.name}`, {
            action: {
              label: "Try again",
              onClick: () => {
                importOne(profile);
              },
            },
            cause: error,
          });
          void refresh();
        },
        onSuccess: ({ added }) => {
          if (added === 0) {
            toast(`No new bookmarks in ${browser.name}`, { lead });
          } else {
            toast.success(
              added === 1
                ? "Imported 1 bookmark"
                : `Imported ${added.toLocaleString(displayLocale)} bookmarks`,
              { lead, line: `From ${browser.name}` },
            );
          }
          void refresh();
        },
      },
    );
  };
  const start = async () => {
    let profiles = offer.profiles;
    if (profiles === null) {
      const opened = await openBrowser({ browser: browser.id }).catch(
        (error: unknown) => {
          toast.error(`Couldn’t read ${browser.name}’s bookmarks`, {
            cause: error,
          });
          return undefined;
        },
      );
      if (opened === undefined || "canceled" in opened) {
        return;
      }
      if ("otherFolder" in opened) {
        toast.error(`Choose ${browser.name}’s folder to import from it`);
        return;
      }
      profiles = opened.profiles;
      void refresh();
    }
    const choices = profiles.filter((profile) => profile.bookmarks > 0);
    const [only] = choices;
    if (choices.length > 1) {
      setMenuProfiles(choices);
    } else if (only) {
      importOne(only);
    } else {
      toast(`No bookmarks in ${browser.name}`, { lead });
    }
  };
  // The No bookmarks panel's fill and corners, and no outline, so the two
  // read as one group.
  return (
    <div className="flex items-center gap-2.5 rounded-2xl bg-black/2 py-3 pr-3 pl-2.5 dark:bg-white/3">
      <Button
        aria-label="Close"
        onClick={() => {
          dismiss(dismissalKey.browserImport);
        }}
        size="icon-sm"
        variant="ghost-muted"
      >
        <XIcon />
      </Button>
      {browser.iconUrl ? (
        // A Mac app's icon has a clear margin around its shape, so there the
        // picture is drawn larger than its box, which then cuts the shape's
        // corners a little rounder.
        <span className="block size-5.5 shrink-0 overflow-hidden rounded-[7px]">
          <img
            alt=""
            className={isMacOS() ? "-m-0.75 size-7 max-w-none" : "size-full"}
            src={browser.iconUrl}
          />
        </span>
      ) : (
        <GlobeIcon className="size-5.5 shrink-0 text-muted-foreground" />
      )}
      {/* copy: neil */}
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
        Import bookmarks from {browser.name}
      </span>
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) {
            void start();
          } else {
            setMenuProfiles(null);
          }
        }}
        open={menuProfiles !== null}
      >
        <DropdownMenuTrigger asChild>
          <Button
            disabled={isOpening || isImporting}
            size="sm"
            variant="secondary"
          >
            Import
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-80 min-w-56">
          {(menuProfiles ?? []).map((profile) => (
            <DropdownMenuItem
              key={profile.dir}
              onSelect={() => {
                importOne(profile);
              }}
            >
              <span className="flex min-w-0 flex-1 items-baseline gap-2">
                <span className="truncate">{profile.name}</span>
                {profile.email === undefined ? null : (
                  <span className="truncate text-xs text-muted-foreground">
                    {profile.email}
                  </span>
                )}
              </span>
              {profile.imported ? (
                <CheckIcon aria-label="Imported" className="ml-auto size-3.5" />
              ) : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
