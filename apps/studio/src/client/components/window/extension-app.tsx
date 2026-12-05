import { Button } from "@/client/components/ui/button";
import { Spinner } from "@/client/components/ui/spinner";
import {
  AccountRow,
  AccountsCard,
  AskCard,
  RowMenu,
} from "@/client/components/window/app-page-parts";
import {
  ButtonMenuItems,
  openExtensionPopup,
} from "@/client/components/window/browser-extension-buttons";
import {
  type BrowserExtension,
  isRefused,
  NotWorkingNote,
  useBrowserExtensions,
  useExtensionActions,
} from "@/client/components/window/browser-extensions";
import { PageSection } from "@/client/components/window/page-section";
import { useWindowTabs } from "@/client/components/window/window-tabs";
import { isLinux, isMacOS } from "@/client/lib/utils";
import {
  CHROME_WEB_STORE_URL,
  chromeWebStorePageOf,
  desktopAppSteps,
} from "@/shared/browser-extensions";
import { APP_NAME } from "@instrument-org/shared";
import { useState } from "react";

/**
 * Where a service added as a Chrome extension stands in this browser: not
 * added, being added in the store tab its page opened, added with its
 * desktop app refusing this browser, or added and filling.
 */
export type ExtensionAppStanding =
  | { kind: "add" }
  | { kind: "connect"; extension: BrowserExtension }
  | { kind: "added"; extension: BrowserExtension }
  | { kind: "store"; tab: string };

export function extensionAppStanding({
  extension,
  storeTab,
}: {
  extension: BrowserExtension | undefined;
  storeTab: string | undefined;
}): ExtensionAppStanding {
  if (extension !== undefined) {
    return isRefused(extension)
      ? { extension, kind: "connect" }
      : { extension, kind: "added" };
  }
  return storeTab === undefined
    ? { kind: "add" }
    : { kind: "store", tab: storeTab };
}

/**
 * Whether a page's address is the extension's own page on the Chrome Web
 * Store, which the store gives a name in its path after it opens:
 * `/detail/<name>/<id>`.
 */
export function isStorePageOf(url: string | undefined, storeId: string) {
  return (
    url?.startsWith(CHROME_WEB_STORE_URL) === true &&
    URL.parse(url)?.pathname.split("/").includes(storeId) === true
  );
}

/**
 * The extension a service is added as, as the browser runs it, and the
 * store tab its page opened while that is still open: what the service's
 * page stands on in place of an app record.
 */
export function useExtensionApp(storeId: string): ExtensionAppStanding {
  const extension = useBrowserExtensions().find(({ id }) => id === storeId);
  const storeTab = useWindowTabs().allTabs.find(
    (tab) =>
      tab.kind === "page" && isStorePageOf(tab.url ?? tab.openedUrl, storeId),
  )?.id;
  return extensionAppStanding({ extension, storeTab });
}

/**
 * A service added as a Chrome extension, on its page: one card for the step
 * it waits on (adding it from the store, finishing there, connecting its
 * desktop app), or once it fills passwords, a row saying so with the
 * extension's own menu; and under either, that chats can't reach it.
 */
export function ExtensionAppSetUp({
  name,
  standing,
  storeId,
}: {
  name: string;
  standing: ExtensionAppStanding;
  storeId: string;
}) {
  const actions = useExtensionActions();
  const windowTabs = useWindowTabs();
  return (
    <>
      {standing.kind === "add" ? (
        <AskCard
          end={
            <Button
              onClick={() => {
                actions.openStore(chromeWebStorePageOf(storeId));
              }}
              size="sm"
              variant="brand"
            >
              Add extension
            </Button>
          }
          line={`Fill your passwords on any site in ${APP_NAME}’s browser.`}
          title={`Add ${name} to this browser`}
        />
      ) : standing.kind === "store" ? (
        <AskCard
          end={
            <div className="flex items-center gap-3">
              <WaitingMark />
              <Button
                className="text-foreground"
                onClick={() => {
                  windowTabs.select(standing.tab);
                }}
                size="sm"
                variant="outline"
              >
                Open store
              </Button>
            </div>
          }
          line="Press the install button in the tab that opened."
          title="Finish in the Chrome Web Store"
        />
      ) : standing.kind === "connect" ? (
        <ConnectDesktopAppCard extension={standing.extension} />
      ) : (
        <>
          {standing.extension.notWorking ? (
            <NotWorkingNote className="mt-8">
              {standing.extension.notWorking}
            </NotWorkingNote>
          ) : null}
          <AccountsCard>
            <AccountRow
              end={
                <RowMenu label={`More for ${name}`}>
                  <ButtonMenuItems extension={standing.extension} />
                </RowMenu>
              }
              line={
                standing.extension.enabled
                  ? "Fills passwords in this browser"
                  : "Turned off"
              }
              title={name}
            />
          </AccountsCard>
        </>
      )}
      <p className="mt-6 text-sm leading-6 text-muted-foreground">
        Chats can’t open your vault.
      </p>
    </>
  );
}

/**
 * A service's Chrome extension offered beside its way in, under the page's
 * own card: one row for the step it waits on (adding it from the store,
 * finishing there), or once it runs, the extension with its own menu. A
 * desktop app refusing this browser gets its card, as on an extension's own
 * page.
 */
export function ExtensionSection({
  description,
  name,
  standing,
  storeId,
}: {
  description: string;
  name: string;
  standing: ExtensionAppStanding;
  storeId: string;
}) {
  const actions = useExtensionActions();
  const windowTabs = useWindowTabs();
  if (standing.kind === "connect") {
    return <ConnectDesktopAppCard extension={standing.extension} />;
  }
  return (
    <div className="mt-8">
      <PageSection title="Browser extension">
        {standing.kind === "added" && standing.extension.notWorking ? (
          <NotWorkingNote className="mt-2">
            {standing.extension.notWorking}
          </NotWorkingNote>
        ) : null}
        <div className="mt-2 rounded-2xl border border-border bg-card">
          {standing.kind === "add" ? (
            <AccountRow
              end={
                <Button
                  className="text-foreground"
                  onClick={() => {
                    actions.openStore(chromeWebStorePageOf(storeId));
                  }}
                  size="sm"
                  variant="outline"
                >
                  Add extension
                </Button>
              }
              line={description}
              title={`${name} extension`}
            />
          ) : standing.kind === "store" ? (
            <AccountRow
              end={
                <>
                  <WaitingMark />
                  <Button
                    className="ml-1.5 text-foreground"
                    onClick={() => {
                      windowTabs.select(standing.tab);
                    }}
                    size="sm"
                    variant="outline"
                  >
                    Open store
                  </Button>
                </>
              }
              line="Press the install button in the tab that opened."
              title="Finish in the Chrome Web Store"
            />
          ) : (
            <AccountRow
              end={
                <RowMenu label={`More for ${standing.extension.name}`}>
                  <ButtonMenuItems extension={standing.extension} />
                </RowMenu>
              }
              line={
                standing.extension.enabled
                  ? "Added to this browser"
                  : "Turned off"
              }
              title={`${name} extension`}
            />
          )}
        </div>
      </PageSection>
    </div>
  );
}

function WaitingMark() {
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Spinner className="size-3" delay={0} />
      Waiting
    </span>
  );
}

/**
 * The card for an extension whose desktop app refuses this browser, in the
 * words of its button's popover (`ConnectDesktopApp`): Connect opens the app
 * with the steps beside it and waits until it takes this browser, and Use
 * without the app leaves the extension to be signed in to on its own. Where
 * the app has no screen for adding a browser (Linux), the way to sign in
 * from the extension.
 */
function ConnectDesktopAppCard({ extension }: { extension: BrowserExtension }) {
  const actions = useExtensionActions();
  const [isWaiting, setWaiting] = useState(false);
  const appName = extension.desktopApp?.name ?? extension.name;
  const hasSteps =
    desktopAppSteps(
      appName,
      isMacOS() ? "mac" : isLinux() ? "linux" : "windows",
    ) !== null;
  if (!hasSteps) {
    return (
      <AskCard
        end={
          <Button
            onClick={() => {
              actions.setWithoutDesktopApp(extension, true);
              openExtensionPopup(extension.id);
            }}
            size="sm"
            variant="brand"
          >
            Sign in
          </Button>
        }
        line={`${appName} can’t connect to ${APP_NAME} on this computer, so sign in from the extension instead.`}
        title={`Sign in to ${appName}`}
      />
    );
  }
  if (isWaiting) {
    return (
      <AskCard
        end={
          <div className="flex items-center gap-3">
            <WaitingMark />
            <Button
              onClick={() => {
                setWaiting(false);
              }}
              size="sm"
              variant="ghost"
            >
              Cancel
            </Button>
            <Button
              className="text-foreground"
              onClick={() => {
                actions.openDesktopApp(extension);
              }}
              size="sm"
              variant="outline"
            >
              Open {appName}
            </Button>
          </div>
        }
        line={`The steps are beside the ${appName} window.`}
        title={`Finish in ${appName}`}
      />
    );
  }
  return (
    <AskCard
      end={
        <div className="flex items-center gap-3">
          <button
            className="text-xs text-muted-foreground hover:text-foreground"
            onClick={() => {
              actions.setWithoutDesktopApp(extension, true);
            }}
            type="button"
          >
            Use without the app
          </button>
          <Button
            onClick={() => {
              setWaiting(true);
              actions.openDesktopApp(extension);
            }}
            size="sm"
            variant="brand"
          >
            Connect
          </Button>
        </div>
      }
      line={`Fill passwords from the ${appName} app without signing in again.`}
      title={`Connect the ${appName} app`}
    />
  );
}
