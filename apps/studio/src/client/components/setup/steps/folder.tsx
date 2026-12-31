import {
  showRefusal,
  useFolderPick,
} from "@/client/components/instrument-folder";
import {
  destinationStep,
  type MoveRefusal,
  suggestedDestination,
} from "@/client/components/instrument-folder-steps";
import { TermsFooter } from "@/client/components/terms-footer";
import { Button } from "@/client/components/ui/button";
import { RadioGroup } from "@/client/components/ui/radio-group";
import { Spinner } from "@/client/components/ui/spinner";
import { folderOf } from "@/shared/window/host-path";
import { toast } from "@/client/lib/toast";
import { cn, isMacOS, osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { type CloudService } from "@instrument-org/workspace/client";
import { CloudIcon } from "@phosphor-icons/react/Cloud";
import { DesktopIcon } from "@phosphor-icons/react/Desktop";
import { FolderOpenIcon } from "@phosphor-icons/react/FolderOpen";
import { HouseIcon } from "@phosphor-icons/react/House";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useReducer, useState } from "react";

import { FolderLocation, FolderNote, PlaceRow } from "../kit/folder-row";
import {
  PageAfterSetupCard,
  usePageAfterSetup,
} from "../kit/page-after-setup-card";
import { SetupRowButton } from "../kit/setup-row";
import { SetupFooter, SetupPage } from "../kit/setup-page";
import { SetupPageSwitch } from "../kit/setup-page-switch";
import {
  folderFlowStep,
  initialFolderFlow,
  type SuggestedPlace,
} from "../folder-flow";
import { PackedFolder } from "../folder-illustration";
import { SetupRehearsal } from "../setup-rehearsal";
import { type SetupStepProps } from "../step-props";
import { useSetupState } from "../use-setup-state";
import { WelcomeBurst } from "../welcome-burst";
import { LostFolderPage } from "./lost-folder";
import { OtherComputerQuestion } from "./other-computer-question";

/** How long the page saying the app restarts shows before the restart. */
const RESTART_NOTICE_MS = 3000;

/**
 * What `work` comes to, or nothing once what it threw is said in a toast
 * headed `failure`.
 */
async function toastingFailure<T>(
  failure: string,
  work: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await work();
  } catch (error) {
    toast.error(failure, { cause: error });
    return undefined;
  }
}

/**
 * Where the Instrument folder lives (frames 05 to 09). A new folder in
 * Documents is suggested, and nothing is made there until Continue, which is
 * when a Mac that guards Documents asks. Change picks another place the way
 * Settings › Storage does (`useFolderPick`): a folder named for the app
 * inside the pick, with the one question a pick can raise asked straight
 * after it. A refusal of Documents falls back to the home folder with a note
 * and Fix; an Instrument folder already there is opened rather than moved
 * into, and Continue says Open. Before a new one is made where a cloud
 * service syncs, the page asks whether another computer has one that may
 * still be arriving (`OtherComputerQuestion`), and waits for it if so.
 *
 * On a Mac whose Documents iCloud doesn't already sync, iCloud Drive is
 * offered beside Documents (`FolderChoice`), so the folder is on every Mac
 * the person uses. It is looked at only on Continue too, where macOS asks
 * about iCloud Drive as it does about Documents: a refusal leaves Documents
 * chosen and says how to allow it, and an Instrument folder already there,
 * from another Mac, is opened as one in Documents is. Where iCloud does
 * sync Documents, the folder there is said to be in iCloud Drive.
 *
 * On a first launch it is setup's first step, and opens on Welcome, what
 * the app is with Get started, before the folder: Continue makes the folder
 * there, or opens the Instrument
 * folder already in it, and the app starts in it with no restart; the
 * window loads again on the next step. When the launch couldn't open the
 * folder a workspace had, the page says why first (`LostFolderPage`), and
 * the person gets it back, finds it, or starts over in a new one, which
 * picks as a first launch does. For a workspace already running
 * from the app's own data, moving it, or opening one that is already an
 * Instrument folder, restarts the app, so the page says that first and
 * holds the step on screen meanwhile.
 */
export function FolderStep({ hold, onBack, onContinue }: SetupStepProps) {
  const facts = useSetupState()?.facts;
  const hasChats = facts?.hasChats ?? false;
  // No workspace yet: this page places it. A first launch, or a folder lost.
  const isUnplaced = facts?.hasWorkspace === false;
  const lostFolder = facts?.lostFolder ?? null;
  const isFirst = isUnplaced && lostFolder === null;
  const { data: offered } = useQuery(
    rpcClient.workspaces.offered.queryOptions(),
  );
  const [flow, dispatch] = useReducer(
    folderFlowStep,
    isFirst,
    initialFolderFlow,
  );
  const { lostPast, note, page, picked, place: chosenPlace, triedOpen } = flow;
  const [busy, setBusy] = useState(false);
  // The new folder Continue would make, while the person says whether another
  // computer's is on its way there; kept as the question closes.
  const [asked, setAsked] = useState<{
    create: boolean;
    path: string;
    service: CloudService;
  } | null>(null);
  const [isAsking, setAsking] = useState(false);
  const pick = useFolderPick((destination) => {
    dispatch({ destination, lost: lostFolder !== null, type: "picked" });
  });
  /**
   * Picks another folder, busy until its check is answered: what the check
   * reads may still be downloading, or macOS may be asking about it.
   */
  const choose = async (startingAt: string) => {
    setBusy(true);
    await pick.choose(startingAt).catch((error: unknown) => {
      toast.error(`${APP_NAME} couldn’t check that folder`, { cause: error });
    });
    setBusy(false);
  };

  const { data: iCloud, refetch: refetchICloud } = useQuery(
    rpcClient.workspaces.iCloudDrive.queryOptions(),
  );
  // Coming back from System Settings, where iCloud Drive may have been
  // turned on.
  useEffect(() => {
    const onFocus = () => {
      void refetchICloud();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
    };
  }, [refetchICloud]);
  const offersICloud = iCloud?.kind === "on" || iCloud?.kind === "off";
  const iCloudPath = iCloud?.kind === "on" ? iCloud.path : undefined;
  // Where the suggested folder goes: iCloud Drive where it is offered, on,
  // chosen and not refused; Documents otherwise.
  const suggestedPlace: SuggestedPlace =
    chosenPlace === "icloud" &&
    iCloudPath !== undefined &&
    note !== "iCloudDenied"
      ? "icloud"
      : "mac";
  const suggestedPath =
    suggestedPlace === "icloud" ? iCloudPath : offered?.inDocuments;
  const isChoosing = offersICloud && picked === null;

  // On a first launch on a Mac, the folder suggested in Documents is looked
  // at only on Continue: a folder the app makes there needs no asking, and
  // one already there makes the Mac ask, which should follow the person's
  // press rather than the page. iCloud Drive asks too, so wherever it is
  // offered both are looked at on Continue.
  const looksOnContinue =
    picked === null && ((isUnplaced && isMacOS()) || offersICloud);
  const { data: suggestedPick } = useQuery(
    rpcClient.workspaces.checkPick.queryOptions({
      input:
        offered === undefined ||
        iCloud === undefined ||
        picked !== null ||
        looksOnContinue
          ? skipToken
          : { path: offered.inDocuments },
    }),
  );
  const suggested = suggestedPick && suggestedDestination(suggestedPick.folder);
  // The folder on screen: the one picked, or the one in Documents setup
  // suggests, once the offered folders have loaded.
  const shown = picked ?? suggested;
  const target = shown?.path ?? suggestedPath;

  /** What Continue does with a folder it can't take: a note where the page has one, else a toast. */
  const refuse = async (
    current: { inDocuments: string; inHome: string },
    path: string,
    reason: MoveRefusal,
  ) => {
    dispatch({ type: "moveEnded" });
    if (
      (reason === "unwritable" || reason === "missing") &&
      path === iCloudPath
    ) {
      // iCloud Drive refused, or turned off since the page asked: Documents
      // is chosen instead. Its folder still there, the folder couldn't be
      // made in it, which is a refusal, and the row says how to allow it.
      const { data: now } = await refetchICloud();
      dispatch({
        note:
          reason === "unwritable" || now?.kind === "on" ? "iCloudDenied" : null,
        type: "iCloudRefused",
      });
    } else if (
      (reason === "unwritable" || reason === "missing") &&
      path === current.inDocuments
    ) {
      // Documents refused, or a computer with no Documents folder (some
      // Linux desktops): the home folder is where it goes instead.
      const home = await rpcClient.workspaces.checkPick.call({
        path: folderOf(current.inHome),
      });
      dispatch({
        note: reason === "unwritable" ? "denied" : "noDocuments",
        picked: home.folder,
        type: "fellBack",
      });
    } else {
      showRefusal(reason, { current: undefined, path });
    }
  };

  /**
   * Places a first launch's workspace in `path`, made there or opened,
   * then loads the window again, where setup goes on at the next step.
   */
  const place = async (
    current: { inDocuments: string; inHome: string },
    path: string,
    how:
      | { create: boolean; type: "move" }
      | { anyway?: true; type: "open" }
      | { type: "wait" },
  ) => {
    hold();
    dispatch({ how: how.type === "move" ? "move" : "open", type: "moving" });
    const settled = await toastingFailure(
      `Couldn’t set up your ${APP_NAME} folder`,
      async () => {
        const placed = await rpcClient.workspaces.place.call({
          create: how.type === "move" && how.create,
          ...(how.type === "open" && how.anyway && { openAnyway: true }),
          path,
          ...(how.type === "wait" && { waits: true }),
        });
        if (placed.kind === "placed") {
          window.location.reload();
          return true;
        }
        if (placed.kind === "syncing") {
          dispatch({ type: "stillSyncing" });
          return true;
        }
        // Another workspace, opened by a restart (`choosePlacement`).
        if (placed.kind === "relaunching" || placed.kind === "on-next-launch") {
          return true;
        }
        if (placed.kind === "refused") {
          await refuse(current, path, placed.reason);
          return true;
        }
        if (placed.kind === "unreachable") {
          toast.error(`${APP_NAME} can’t read that folder right now`);
        }
        return false;
      },
    );
    if (settled !== true) {
      dispatch({ type: "moveEnded" });
    }
  };

  /** Moves into `path` (or opens it), restarting the app. */
  const go = async (
    current: { inDocuments: string; inHome: string },
    path: string,
    how: { create: boolean; type: "move" } | { type: "open" },
  ) => {
    if (isUnplaced) {
      await place(current, path, how);
      return;
    }
    hold();
    dispatch({ how: how.type, type: "moving" });
    // The restart is said long enough to read before it happens.
    await new Promise((resolve) => {
      window.setTimeout(resolve, RESTART_NOTICE_MS);
    });
    const settled = await toastingFailure(
      `Couldn’t move your ${APP_NAME} folder`,
      async () => {
        if (how.type === "open") {
          const opened = await rpcClient.workspaces.open.call({ path });
          if (
            opened.outcome === "relaunching" ||
            opened.outcome === "unsupported"
          ) {
            onContinue();
            return true;
          }
          if (opened.outcome === "canceled") {
            toast.info(`Your ${APP_NAME} folder wasn’t opened`, {
              description: `${APP_NAME} stayed open so your chats can finish.`,
            });
            return false;
          }
          toast.error(`${APP_NAME} can’t open that folder`);
          return false;
        }
        const moved = await rpcClient.workspaces.move.call({
          create: how.create,
          path,
        });
        if (moved.kind === "relaunching" || moved.kind === "on-next-launch") {
          onContinue();
          return true;
        }
        if (moved.kind === "refused") {
          await refuse(current, path, moved.reason);
          return true;
        }
        if (moved.kind === "canceled") {
          toast.info(`Your ${APP_NAME} folder wasn’t moved`, {
            description: `${APP_NAME} stayed open so your chats can finish.`,
          });
        }
        return false;
      },
    );
    if (settled !== true) {
      dispatch({ type: "moveEnded" });
    }
  };

  /**
   * Continue: the folder on screen made, moved into or opened. The
   * suggested folder is looked at here when it wasn't before, and what it
   * turns out to be (an Instrument folder, or one with other files in it)
   * is said first, so the next Continue goes on.
   */
  const proceed = async () => {
    if (!offered || suggestedPath === undefined) {
      return;
    }
    setBusy(true);
    await toastingFailure(
      `${APP_NAME} couldn’t check that folder`,
      async () => {
        const seen = picked ?? suggested;
        const destination =
          seen ??
          suggestedDestination(
            (
              await rpcClient.workspaces.checkPick.call({
                path: suggestedPath,
              })
            ).folder,
          );
        const step = destinationStep(destination, { opens: true });
        if (step.type === "refused") {
          await refuse(offered, destination.path, step.reason);
          return;
        }
        if (seen === undefined && step.type === "open") {
          dispatch({ destination, type: "suggestionSeen" });
          return;
        }
        if (seen === undefined && destination.contents === "files") {
          pick.settle({ folder: destination }, folderOf(destination.path));
          return;
        }
        if (step.type === "move" && isUnplaced) {
          const service = await rpcClient.workspaces.mayArrive.call({
            path: destination.path,
          });
          if (service !== null) {
            setAsked({ create: step.create, path: destination.path, service });
            setAsking(true);
            return;
          }
        }
        if (step.type === "open" || step.type === "move") {
          await go(offered, destination.path, step);
        }
      },
    );
    setBusy(false);
  };

  const opens =
    shown !== undefined &&
    destinationStep(shown, { opens: true }).type === "open";
  const { data: openedSummary } = useQuery(
    rpcClient.workspaces.summary.queryOptions({
      input: opens ? { path: shown.path } : skipToken,
    }),
  );
  const openedChats = openedSummary?.chats ?? 0;
  return (
    <SetupPageSwitch
      depth={page.kind === "welcome" ? 0 : page.kind === "choose" ? 1 : 2}
      page={page.kind === "choose" ? "folder" : page.kind}
      sharedHero={["welcome", "folder"]}
    >
      {page.kind === "welcome" ? (
        <WelcomeWithRehearsal
          inDocuments={offered?.inDocuments}
          onStart={() => {
            dispatch({ type: "start" });
          }}
        />
      ) : page.kind === "moving" ? (
        <MovingPage how={page.how} hasChats={hasChats} restarts={!isUnplaced} />
      ) : lostFolder !== null && lostPast === null && offered ? (
        <>
          <LostFolderPage
            autoReach={!triedOpen}
            lost={lostFolder}
            onCreate={() => {
              void place(offered, lostFolder.path, {
                create: true,
                type: "move",
              });
            }}
            onFind={() => {
              void choose(folderOf(lostFolder.path));
            }}
            onOpen={() => {
              dispatch({ type: "openedLost" });
              return place(offered, lostFolder.path, { type: "open" });
            }}
            onOpenAnyway={() => {
              void place(offered, lostFolder.path, {
                anyway: true,
                type: "open",
              });
            }}
            onStartOver={() => {
              dispatch({ type: "startOver" });
            }}
          />
          {pick.dialog}
        </>
      ) : (
        <SetupPage
          footer={
            <SetupFooter
              label="Continue"
              next={target === undefined ? "off" : "primary"}
              onBack={
                isFirst
                  ? () => {
                      dispatch({ type: "backToWelcome" });
                    }
                  : lostPast !== null
                    ? () => {
                        dispatch({ type: "backToLost" });
                      }
                    : onBack
              }
              onContinue={() => {
                void proceed();
              }}
              pending={busy}
            />
          }
          hero={<PackedFolder />}
          subtitle={
            lostPast === "new" && picked === null
              ? `${APP_NAME} will start fresh in this new location. Your old chats will stay in your old folder.`
              : offersICloud
                ? `This is where ${APP_NAME} stores your chats, projects and the files it makes.`
                : `This is where ${APP_NAME} stores your chats, projects and the files it makes. Most people put it in their Documents folder.`
          }
          title={
            lostPast === "new" && picked === null
              ? "Where do you want to place your new Instrument folder?"
              : "Where do you want to place your Instrument folder?"
          }
        >
          {isChoosing && offered ? (
            <FolderChoice
              documents={offered.inDocuments}
              iCloud={iCloudPath}
              isDenied={note === "iCloudDenied"}
              onChooseAnother={() => {
                if (target !== undefined) {
                  void choose(folderOf(target));
                }
              }}
              onPlace={(chosen) => {
                dispatch({ place: chosen, type: "placeChosen" });
              }}
              place={suggestedPlace}
            />
          ) : (
            <div className="mt-8 flex w-140 max-w-full flex-col">
              <FolderLocation
                destination={shown}
                line={
                  iCloud?.kind === "documents-in-icloud" &&
                  target === offered?.inDocuments
                    ? `In iCloud Drive, so you can use ${APP_NAME} on your other Macs too.`
                    : undefined
                }
                onChange={
                  target === undefined
                    ? undefined
                    : () => {
                        void choose(folderOf(target));
                      }
                }
                path={target}
                withContents={!opens}
              >
                {opens && note === null && (
                  <FolderNote
                    icon={
                      shown.path === iCloudPath ? (
                        <CloudIcon />
                      ) : (
                        <FolderOpenIcon />
                      )
                    }
                    line={
                      openedChats > 0
                        ? `Continue to pick up your ${openedChats === 1 ? "chat" : `${String(openedChats)} chats`} from before, or press Change to start fresh somewhere else.`
                        : "Continue to pick up where you left off, or press Change to start fresh somewhere else."
                    }
                    title="You already have an Instrument folder here"
                  />
                )}
                {note === "denied" && (
                  <FolderNote
                    action={{
                      label: "Fix",
                      onClick: () => {
                        if (offered) {
                          void choose(folderOf(offered.inDocuments));
                        }
                      },
                    }}
                    line="Most users place their Instrument folder in Documents. If you don’t allow access, it goes in your home folder instead."
                    // copy: neil
                    title={`${APP_NAME} was denied access to your Documents folder.`}
                  />
                )}
                {note === "noDocuments" && (
                  <FolderNote
                    icon={<HouseIcon />}
                    line={`${APP_NAME} will put its folder in your home folder instead. Press Continue to use it, or Change to pick another place.`}
                    title="You don’t have a Documents folder"
                  />
                )}
              </FolderLocation>
            </div>
          )}
          {pick.dialog}
          {asked && offered && (
            <OtherComputerQuestion
              onCreate={() => {
                void place(offered, asked.path, {
                  create: asked.create,
                  type: "move",
                });
              }}
              onOpenChange={setAsking}
              onWait={() => {
                void place(offered, asked.path, { type: "wait" });
              }}
              open={isAsking}
              service={asked.service}
            />
          )}
        </SetupPage>
      )}
    </SetupPageSwitch>
  );
}

/**
 * Where the suggested folder goes, on a Mac that doesn't already sync
 * Documents to iCloud: iCloud Drive, for the person's other Macs, or
 * Documents on this Mac, each with the folder it makes there, and Choose
 * Another Folder… for anywhere else. With iCloud Drive off (`iCloud`
 * undefined), or refused (`isDenied`), its row can't be chosen and offers
 * System Settings, where it is turned on or allowed.
 */
function FolderChoice({
  documents,
  iCloud,
  isDenied,
  onChooseAnother,
  onPlace,
  place,
}: {
  documents: string;
  iCloud: string | undefined;
  isDenied: boolean;
  onChooseAnother: () => void;
  onPlace: (place: SuggestedPlace) => void;
  place: SuggestedPlace;
}) {
  const isOff = iCloud === undefined || isDenied;
  return (
    <div className="mt-8 flex w-140 max-w-full flex-col gap-3">
      <div className="flex flex-col rounded-2xl border bg-card p-2">
        <RadioGroup
          aria-label="Folder location"
          className="grid-cols-[minmax(0,1fr)] gap-0"
          onValueChange={(value) => {
            onPlace(value === "icloud" ? "icloud" : "mac");
          }}
          value={place}
        >
          <PlaceRow
            end={
              isOff ? (
                <SetupRowButton
                  onClick={() => {
                    if (isDenied) {
                      // Chosen again for the Continue after it is allowed.
                      onPlace("icloud");
                    }
                    const opening = isDenied
                      ? rpcClient.features.openPrivacySettings.call({
                          pane: "FilesAndFolders",
                        })
                      : rpcClient.utils.openExternalLink.call({
                          url: ICLOUD_SETTINGS_URL,
                        });
                    opening.catch((error: unknown) => {
                      toast.error(
                        `Couldn’t open ${osConventions().systemSettings}`,
                        { cause: error },
                      );
                    });
                  }}
                >
                  Open {osConventions().systemSettings}
                </SetupRowButton>
              ) : undefined
            }
            icon={<CloudIcon />}
            id="setup-place-icloud"
            isOff={isOff}
            isSelected={place === "icloud"}
            line={
              isDenied
                ? `Turn on iCloud Drive for ${APP_NAME} in ${osConventions().systemSettings}.`
                : iCloud === undefined
                  ? `Turn on iCloud Drive in ${osConventions().systemSettings} to use ${APP_NAME} on your other Macs.`
                  : `Use ${APP_NAME} on your other Macs too.`
            }
            path={isOff ? undefined : iCloud}
            title="iCloud Drive"
            value="icloud"
          />
          <div aria-hidden className="ml-17.5 h-px" />
          <PlaceRow
            icon={<DesktopIcon />}
            id="setup-place-mac"
            isSelected={place === "mac"}
            path={documents}
            title={osConventions().computer}
            value="mac"
          />
        </RadioGroup>
      </div>
      <button
        className="self-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
        onClick={onChooseAnother}
        type="button"
      >
        Choose another folder…
      </button>
    </div>
  );
}

/** The iCloud page of System Settings, where iCloud Drive is turned on. */
const ICLOUD_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.systempreferences.AppleIDSettings:icloud";

/**
 * Welcome, and while it waits for Get started, its move into the folder's
 * page played out of sight once (`SetupRehearsal`), so the one the person
 * starts runs on time on a first launch.
 */
function WelcomeWithRehearsal({
  inDocuments,
  onStart,
}: {
  inDocuments: string | undefined;
  onStart: () => void;
}) {
  return (
    <>
      <WelcomePage onStart={onStart} />
      <SetupRehearsal
        pages={[
          { key: "welcome", node: <WelcomePage onStart={noop} /> },
          {
            key: "folder",
            node: (
              <SetupPage
                footer={<SetupFooter onBack={noop} onContinue={noop} />}
                hero={<PackedFolder />}
                subtitle={`This is where ${APP_NAME} stores your chats, projects and the files it makes.`}
                title="Where do you want to place your Instrument folder?"
              >
                {inDocuments !== undefined && (
                  <div className="mt-8 flex w-140 max-w-full flex-col">
                    <FolderLocation path={inDocuments} />
                  </div>
                )}
              </SetupPage>
            ),
          },
        ]}
        sharedHero={["welcome", "folder"]}
      />
    </>
  );
}

function noop() {}

/**
 * A first launch's first page: what the app is, and Get started, before
 * anything is asked of the person.
 */
function WelcomePage({ onStart }: { onStart: () => void }) {
  const page = usePageAfterSetup();
  return (
    <SetupPage
      align="center"
      footer={<TermsFooter className="px-8 pt-5 pb-6" />}
      hero={
        <div className="mb-2">
          <WelcomeBurst />
        </div>
      }
      subtitle={`${APP_NAME} is a desktop app for doing your best work with AI. It works in your files and its own browser, and connects with all your favorite apps.`}
      title={`Welcome to ${APP_NAME}`}
    >
      {page && (
        <PageAfterSetupCard
          line={
            page.guide === null
              ? "Your page opens after setup"
              : "Your guide opens after setup"
          }
          page={page}
        />
      )}
      <Button
        className={cn(
          "h-10 px-8 text-base",
          page ? "mt-8" : "mt-10 bg-white/30 text-foreground dark:bg-white/5",
        )}
        onClick={onStart}
        variant={page ? "brand" : "outline"}
      >
        Get started
      </Button>
    </SetupPage>
  );
}

/**
 * What shows while Continue makes or opens the folder. Where that restarts
 * the app (a move, or the open of a folder that is already an Instrument
 * folder, with a workspace already running), the restart is said before it
 * happens.
 */
function MovingPage({
  how,
  hasChats,
  restarts,
}: {
  how: "move" | "open";
  hasChats: boolean;
  restarts: boolean;
}) {
  return (
    <SetupPage
      align="center"
      hero={<Spinner className="size-6 text-muted-foreground" />}
      subtitle={
        !restarts
          ? undefined
          : how === "open"
            ? `${APP_NAME} will restart to open it`
            : `${APP_NAME} will restart to finish`
      }
      title={
        how === "open"
          ? `Opening your ${APP_NAME} folder`
          : hasChats
            ? `Setting up the new ${APP_NAME}`
            : `Setting up your ${APP_NAME} folder`
      }
    />
  );
}
