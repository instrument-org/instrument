import { Button } from "@/client/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/client/components/ui/collapsible";
import { Spinner } from "@/client/components/ui/spinner";
import { Switch } from "@/client/components/ui/switch";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type ExtensionElsewhere } from "@/shared/browser-extensions";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { StorefrontIcon } from "@phosphor-icons/react/Storefront";
import { useMutation } from "@tanstack/react-query";
import { AdBlockingExtensionRow } from "./ad-blocking-extension-row";
import { PinButton } from "./browser-extension-buttons";
import {
  type BrowserExtension,
  ExtensionIcon,
  canConnect,
  ConnectDesktopAppLine,
  NotWorkingNote,
  useBrowserExtensions,
  useExtensionActions,
  useExtensionsElsewhere,
} from "./browser-extensions";
import { PageSection } from "./page-section";

/** The card a list of extensions is drawn in. */
const LIST_CARD =
  "divide-y rounded-xl bg-card shadow-sm ring-1 ring-black/5 dark:ring-white/10";

/**
 * The Extensions screen, a window tab of its own the way Chrome's page is:
 * ad blocking, built in, and every extension the in-app browser runs, with its words, what of it does
 * not work here (its main job set apart, the rest folded), what to do when
 * its desktop app does not take this browser yet or an update asks for more,
 * whether it is on, its pin for whether its button is in the bar, and Remove; and the way to the Chrome Web Store.
 * Under them, the ones on the person's other computers that are not here,
 * each with Add.
 */
export function ExtensionsPage() {
  const extensions = useBrowserExtensions();
  const elsewhere = useExtensionsElsewhere();
  const actions = useExtensionActions();
  return (
    // The page is worked from its content, which the keys scroll.
    <div
      className="h-full overflow-y-auto scroll-fade-y outline-none"
      data-keyboard-home
      tabIndex={-1}
    >
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-8 @xl/app-content:px-6 @5xl/app-content:px-8 @5xl/app-content:pt-14">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-semibold">Extensions</h1>
            <p className="mt-1 text-[13px] text-muted-foreground">
              They run in the in-app browser, the way they do in Chrome.
            </p>
          </div>
          <Button
            onClick={() => {
              actions.openStore();
            }}
            variant="default"
          >
            <StorefrontIcon />
            Chrome Web Store
          </Button>
        </div>
        <div className={cn("mt-6", LIST_CARD)}>
          <AdBlockingExtensionRow />
          {extensions.length === 0 ? (
            <p className="px-5 py-12 text-center text-[13px] text-muted-foreground">
              Nothing is installed yet. Anything you add from the Chrome Web
              Store shows up here.
            </p>
          ) : (
            extensions.map((extension) => (
              <ExtensionRow extension={extension} key={extension.id} />
            ))
          )}
        </div>
        {elsewhere.length > 0 && (
          <div className="mt-10">
            <PageSection title="On your other computers">
              <div className={LIST_CARD}>
                {elsewhere.map((extension) => (
                  <ElsewhereRow extension={extension} key={extension.id} />
                ))}
              </div>
            </PageSection>
          </div>
        )}
      </div>
    </div>
  );
}

/** An extension on another of the person's computers, with Add, which asks before anything is added. */
function ElsewhereRow({ extension }: { extension: ExtensionElsewhere }) {
  const { isPending, mutate: add } = useMutation(
    rpcClient.browserExtensions.add.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t add the extension", {
          cause: error,
          line: extension.name,
        });
      },
    }),
  );
  return (
    <div className="flex items-center gap-4 px-5 py-4">
      <ExtensionIcon
        className="size-10 shrink-0"
        extension={{ ...extension, enabled: false }}
      />
      <span className="min-w-0 flex-1 truncate text-[15px] font-medium">
        {extension.name}
      </span>
      <Button
        aria-label={`Add ${extension.name}`}
        disabled={isPending}
        onClick={() => {
          add({ id: extension.id });
        }}
        size="sm"
        variant="secondary"
      >
        {isPending && <Spinner className="size-3.5" delay={0} />}
        Add
      </Button>
    </div>
  );
}

function ExtensionRow({ extension }: { extension: BrowserExtension }) {
  const actions = useExtensionActions();
  return (
    <div className="flex items-start gap-4 px-5 py-4">
      <ExtensionIcon className="size-10 shrink-0" extension={extension} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[15px] font-medium">
            {extension.name}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {extension.version}
          </span>
        </div>
        {extension.description && (
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            {extension.description}
          </p>
        )}
        {extension.notWorking !== null ? (
          <NotWorkingNote className="mt-3">
            {extension.notWorking}
          </NotWorkingNote>
        ) : (
          extension.unsupported.length > 0 && (
            <UnsupportedFeatures features={extension.unsupported} />
          )
        )}
        {extension.update && (
          <div className="mt-3 rounded-lg bg-warning-500/10 px-3 py-2.5 text-[13px] ring-1 ring-warning-500/30">
            <p className="font-medium">
              Version {extension.update.version} also wants to:
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {extension.update.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <Button
              className="mt-2"
              onClick={() => {
                if (extension.update) {
                  actions.acceptUpdate(extension, extension.update.version);
                }
              }}
              size="xs"
              variant="brand"
            >
              Allow and update
            </Button>
          </div>
        )}
        {canConnect(extension) && (
          <div className="mt-3">
            <ConnectDesktopAppLine extension={extension} />
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            onClick={() => {
              actions.openStorePage(extension);
            }}
            size="xs"
            variant="ghost"
          >
            Details
          </Button>
          <Button
            onClick={() => {
              actions.remove(extension);
            }}
            size="xs"
            variant="ghost"
          >
            Remove
          </Button>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {extension.enabled && (
          <PinButton
            onPinnedChange={(pinned) => {
              actions.setPinned(extension, pinned);
            }}
            pinned={extension.pinned}
          />
        )}
        <Switch
          aria-label={
            extension.enabled
              ? `Turn off ${extension.name}`
              : `Turn on ${extension.name}`
          }
          checked={extension.enabled}
          onCheckedChange={(enabled) => {
            actions.setEnabled(extension, enabled);
          }}
        />
      </div>
    </div>
  );
}

/** The features of an extension that don't work here, folded under one line so they don't read as the extension being broken. */
function UnsupportedFeatures({ features }: { features: string[] }) {
  return (
    <Collapsible className="mt-1.5 text-[13px] text-muted-foreground">
      <CollapsibleTrigger className="group flex items-center gap-1">
        <CaretRightIcon className="size-3 transition-transform group-data-[state=open]:rotate-90" />
        {features.length === 1
          ? "1 feature not supported"
          : `${features.length} features not supported`}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="mt-1 list-disc space-y-0.5 pl-9">
          {features.map((feature) => (
            <li key={feature}>{feature}</li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
