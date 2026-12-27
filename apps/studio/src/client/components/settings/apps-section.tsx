import { type AppListItem as App } from "@instrument-org/workspace/client";
import { APPS_HREF } from "@/shared/window/window-tab";
import {
  SettingsCard,
  SettingsEmpty,
  SettingsPageBody,
  SettingsPageHead,
  SettingsRow,
  SettingsSwitchRow,
} from "@/client/components/settings/settings-layout";
import { Button } from "@/client/components/ui/button";
import { Skeleton } from "@/client/components/ui/skeleton";
import { AccountIcon } from "@/client/components/window/account-mark";
import { useAppsBySlug } from "@/client/components/window/apps-by-slug";
import { AppIcon, SignInBadge } from "@/client/components/window/app-icon";
import { AppContextMenu } from "@/client/components/window/app-menu";
import {
  isUncheckedWebApp,
  isUsableOnSite,
} from "@/client/components/window/app-website";
import { waitingLine } from "@/client/components/window/apps-home";
import { useOpenGestures } from "@/client/hooks/use-open-target";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { Switch } from "@/client/components/ui/switch";
import { toast } from "@/client/lib/toast";
import { APP_NAME } from "@instrument-org/shared";
import { useMutation, useQuery } from "@tanstack/react-query";

/**
 * Settings › Apps: the apps this workspace has, each opening its own page,
 * and the way to the Apps page, where a new one is found and connected, as
 * a browser's settings open its extensions.
 */
export function AppsSection() {
  const list = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const directory = useOpenGestures(
    { href: APPS_HREF, kind: "screen" },
    { isLink: true },
  );
  const apps = list.data?.apps ?? [];
  // Connected first, then the ones still being set up, as the Apps page
  // lists them.
  const own = [
    ...apps.filter((app) => app.connectedHere),
    ...apps.filter((app) => !app.connectedHere),
  ];
  return (
    <SettingsPageBody>
      <SettingsPageHead
        actions={
          <Button
            onAuxClick={directory.onAuxClick}
            onClick={directory.onClick}
            onContextMenu={directory.onContextMenu}
            size="sm"
          >
            <PlusIcon />
            Add an app
          </Button>
        }
        title="Apps"
      >
        Connect the services you use and work with them from any chat.
      </SettingsPageHead>
      {/* The list, then the one setting about it, 16px under. */}
      <div className="flex flex-col gap-4">
        {list.data === undefined ? (
          <SettingsCard>
            {Array.from({ length: 3 }, (_, index) => (
              <SettingsRow
                key={index}
                lead={<Skeleton className="size-8 rounded-lg" />}
                title={<Skeleton className="h-4 w-32" />}
              />
            ))}
          </SettingsCard>
        ) : own.length === 0 ? (
          <SettingsEmpty
            description="Add an app to use it from any chat."
            title="No apps connected"
          />
        ) : (
          <SettingsCard>
            {own.map((app) => (
              <AppRow app={app} key={app.slug} />
            ))}
          </SettingsCard>
        )}
        <SettingsCard>
          <SuggestApps />
        </SettingsCard>
      </div>
    </SettingsPageBody>
  );
}

/** Whether a banner over a service's web app offers to add it. */
function SuggestApps() {
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const setSuggestApps = useMutation(
    rpcClient.preferences.setSuggestApps.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change that setting", { cause: error });
      },
    }),
  );
  return (
    <SettingsSwitchRow
      description={`When you visit a website that has an app, ${APP_NAME} offers to add it.`}
      title="Suggest apps"
      {...settingAnchor("suggest-apps")}
    >
      <Switch
        checked={preferences?.suggestApps !== false}
        disabled={setSuggestApps.isPending}
        onCheckedChange={(enabled) => {
          setSuggestApps.mutate({ enabled });
        }}
      />
    </SettingsSwitchRow>
  );
}

/**
 * One of the workspace's apps: its icon, its name, which account or what it
 * waits for, opening its page. The name is the row's button, laid over the
 * whole row, so a press anywhere on it opens the page.
 */
function AppRow({ app }: { app: App }) {
  const page = useOpenGestures(
    { href: `${APPS_HREF}/${app.slug}`, kind: "screen" },
    { isLink: true },
  );
  const waits =
    !app.connectedHere && !isUncheckedWebApp(app) && !isUsableOnSite(app);
  const drawn = useAppsBySlug().get(app.slug);
  const name = drawn?.title ?? app.name;
  const line = app.connectedHere
    ? app.account
    : isUncheckedWebApp(app)
      ? "Added"
      : isUsableOnSite(app)
        ? "Using the website"
        : waitingLine(app);
  // A connection that broke, which the person has to mend, stands out down
  // the list; one that only has a step left to do does not.
  const isBroken =
    waits &&
    (app.status === "failed" ||
      (app.status === "needs-sign-in" && Boolean(app.connection?.error)));
  return (
    <AppContextMenu app={app} name={app.name} opens={page.destinations}>
      <SettingsRow
        className="relative hover:bg-foreground/3"
        description={
          line ? (
            <span
              className={cn(
                "block truncate",
                isBroken && "text-warning-700 dark:text-warning-300",
              )}
            >
              {line}
            </span>
          ) : undefined
        }
        lead={
          <span className="relative inline-flex shrink-0">
            <AccountIcon face={drawn?.face} size={16}>
              <AppIcon
                className="size-8"
                icon={app.icon}
                name={app.name}
                plate
                site={app.site}
              />
            </AccountIcon>
            {isUsableOnSite(app) && <SignInBadge className="ring-card" />}
          </span>
        }
        title={
          <button
            className="min-w-0 text-left outline-none after:absolute after:inset-0 focus-visible:after:inset-ring-3 focus-visible:after:inset-ring-ring/50"
            onAuxClick={page.onAuxClick}
            onClick={page.onClick}
            type="button"
          >
            {name}
          </button>
        }
      >
        <CaretRightIcon className="size-3.5 text-muted-foreground" />
      </SettingsRow>
    </AppContextMenu>
  );
}
