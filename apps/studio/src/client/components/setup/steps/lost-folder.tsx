import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { Button } from "@/client/components/ui/button";
import { Spinner } from "@/client/components/ui/spinner";
import { isMacOS, osConventions } from "@/client/lib/utils";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { type LostFolder, type LostReason } from "@/shared/setup";
import { signInNameOf } from "@/shared/icloud-file";
import { APP_NAME } from "@instrument-org/shared";
import { CLOUD_SERVICE_NAMES } from "@instrument-org/workspace/client";
import { useEffect, useEffectEvent, useState } from "react";

import { useNetworkStatus } from "@/client/hooks/use-network-status";
import { useSyncWait } from "@/client/hooks/use-sync-wait";

import { FolderLocation, FolderNote } from "../kit/folder-row";
import { SetupFooter, SetupPage } from "../kit/setup-page";
import { PackedFolder } from "../folder-illustration";

/**
 * Whether `path` is in the Mac's own iCloud Drive folder, for the reasons
 * only a Mac gives: a folder kept in the cloud by name only, and one macOS
 * refuses, whose switch in System Settings is iCloud Drive's only there. A
 * folder kept in iCloud through Desktop and Documents has no such path, and
 * is said as kept online.
 */
function inMacICloudDrive(path: string): boolean {
  return path.includes("/Library/Mobile Documents/");
}

/** How often a folder still syncing is asked after. */
const SYNCING_RECHECK_MS = 3000;

/** A quiet link under the folder's card, to a way on other than Continue. */
function QuietLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      className="mt-3 h-9 self-center px-3 text-sm"
      onClick={onClick}
      variant="ghost-muted"
    >
      {label}
    </Button>
  );
}

/**
 * The folder step when the workspace's folder couldn't be opened, by the
 * launch or, still syncing, as it was picked:
 * what happened to it, said for the reason (`LostReason`), and the one
 * thing to do about it. A folder kept in the cloud is downloaded as soon
 * as the page shows, and opens by itself once it is back; one that is
 * there but can't be read now opens again with Continue, and one not
 * arrived yet in a synced folder is waited for, asked after every few
 * seconds, and said not to have synced once it has waited long enough, with
 * a button that, once they confirm, opens it as a new Instrument folder for
 * someone who took its `.instrument/` out. One the person said another
 * computer has (`isFromOtherComputer`) is waited for the same way, and the
 * button makes a new folder instead. Finding the
 * folder somewhere else, or starting over in a new one, goes back to the
 * ordinary folder step (`onFind`, `onStartOver`).
 */
export function LostFolderPage({
  autoReach,
  lost,
  onCreate,
  onFind,
  onOpen,
  onOpenAnyway,
  onStartOver,
}: {
  /**
   * Whether a folder kept in the cloud is downloaded as the page shows:
   * once, so a page shown again after an open that failed waits for
   * Continue rather than trying the same open over and over.
   */
  autoReach: boolean;
  lost: LostFolder;
  /** Makes a new folder where another computer's was waited for. */
  onCreate: () => void;
  /** Picks where the folder is now, or another folder. */
  onFind: () => void;
  /** Opens the folder, now that it can be read. */
  onOpen: () => Promise<void>;
  /** Opens a folder still syncing as it is, with a new record. */
  onOpenAnyway: () => void;
  onStartOver: () => void;
}) {
  const [reason, setReason] = useState<LostReason>(lost.reason);
  // The folder is there and only its record isn't, as main last found it.
  const [isFolderHere, setFolderHere] = useState(false);
  const [confirmingOpen, setConfirmingOpen] = useState(false);
  // A Continue that tried again and still couldn't open the folder, so the
  // page shows the press did something.
  const [stillFailing, setStillFailing] = useState(false);
  const [reaching, setReaching] = useState(
    lost.reason === "cloud" && autoReach,
  );
  const iCloud = inMacICloudDrive(lost.path);
  const service = lost.cloudService === "other" ? undefined : lost.cloudService;
  const serviceName = service && CLOUD_SERVICE_NAMES[service];
  const keptIn = iCloud ? "in iCloud" : "online";
  const { computerKind } = osConventions();

  const reach = async () => {
    setReaching(true);
    try {
      const reached = await rpcClient.workspaces.reachLost.call();
      if (reached.kind === "ready") {
        await onOpen();
      } else {
        setReason(reached.reason);
        setStillFailing(true);
      }
    } catch (error) {
      toast.error(`Couldn’t open your ${APP_NAME} folder`, { cause: error });
    }
    setReaching(false);
  };

  const reachOnShow = useEffectEvent(() => {
    if (lost.reason === "cloud" && autoReach) {
      void reach();
    }
  });
  useEffect(() => {
    // Once, for the folder the launch found in the cloud.
    // oxlint-disable-next-line react/set-state-in-effect -- starts the folder's download over RPC; `reaching` already starts true for it, so reach() setting it changes nothing
    reachOnShow();
  }, []);

  // A folder still syncing is asked after every few seconds, and opens by
  // itself once it is here.
  const askWhileSyncing = useEffectEvent(async () => {
    const reached = await rpcClient.workspaces.reachLost.call();
    if (reached.kind === "ready") {
      await onOpen();
    } else {
      setFolderHere(reached.isFolderHere);
      setReason(reached.reason);
    }
  });
  useEffect(() => {
    if (reason !== "syncing") {
      return;
    }
    const ask = () => {
      askWhileSyncing().catch((error: unknown) => {
        toast.error(`Couldn’t open your ${APP_NAME} folder`, { cause: error });
      });
    };
    ask();
    const timer = setInterval(ask, SYNCING_RECHECK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [reason]);
  const syncWait = useSyncWait({
    isOffline: useNetworkStatus()?.status === "offline",
    waitingFor: reason === "syncing" ? lost.path : undefined,
  });

  const tryAgain = (
    <SetupFooter
      back={false}
      onContinue={() => {
        void reach();
      }}
      pending={reaching}
    />
  );

  if (reaching && reason === "cloud") {
    return (
      <SetupPage
        align="center"
        hero={<PackedFolder />}
        subtitle={`To save space, your ${computerKind} moved your Instrument folder off this computer. It’s safe ${keptIn}, and ${APP_NAME} is downloading it now.`}
        title="Finding your Instrument folder"
      >
        <div className="mt-10 flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" />
          Downloading
        </div>
      </SetupPage>
    );
  }

  if (reason === "syncing") {
    const isLate = syncWait === "not-synced";
    const isFromOther = lost.isFromOtherComputer === true;
    const online = `online${service ? ` and signed in to ${signInNameOf(service)}` : ""}`;
    const giveUp = isFromOther
      ? {
          action: "Create new folder",
          label: "Create a new folder",
          line: `Chats and projects from your other computer won’t show up on this ${computerKind}, even after its folder finishes syncing.`,
          onConfirm: onCreate,
          title: `Create a new ${APP_NAME} folder?`,
        }
      : {
          action: "Open anyway",
          label: "Open anyway",
          line: `Chats and projects from your other computers may not show up on this ${computerKind}, even after the folder finishes syncing.`,
          onConfirm: onOpenAnyway,
          title: "Open before it finishes syncing?",
        };
    return (
      <SetupPage
        align="center"
        hero={<PackedFolder />}
        subtitle={
          isFromOther
            ? isLate
              ? `On your other computer, check that your ${APP_NAME} folder is in ${serviceName ?? "the same synced folder"}. On this ${computerKind}, check that you’re ${online}.`
              : `It opens here as soon as it syncs${serviceName ? ` from ${serviceName}` : ""}.`
            : isLate
              ? `Check that this ${computerKind} is ${online}. The folder opens here when it’s ready.`
              : `It’s still syncing${serviceName ? ` from ${serviceName}` : ""} and opens here when it’s ready.`
        }
        title={
          isLate
            ? "Your Instrument folder hasn’t synced yet"
            : "Waiting for your Instrument folder"
        }
      >
        <div className="mt-8 flex w-140 max-w-full flex-col">
          <FolderLocation dim path={lost.path} />
          {!isLate && (
            <div className="mt-6 flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Spinner className="size-4" />
              {serviceName ? `Waiting for ${serviceName}` : "Waiting"}
            </div>
          )}
          <div className="flex flex-wrap justify-center gap-2">
            {/* Not before it is late, and only once confirmed: opening a
                folder that is only slow to arrive makes a second
                `.instrument/`, and the service keeps the real one beside it
                under another name, where nothing reads it. */}
            {isLate && (isFolderHere || isFromOther) && (
              <QuietLink
                label={giveUp.label}
                onClick={() => {
                  setConfirmingOpen(true);
                }}
              />
            )}
            <QuietLink label="Use a different folder…" onClick={onStartOver} />
          </div>
        </div>
        <AlertDialog onOpenChange={setConfirmingOpen} open={confirmingOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{giveUp.title}</AlertDialogTitle>
              <AlertDialogDescription>{giveUp.line}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogAction onClick={giveUp.onConfirm} variant="outline">
                {giveUp.action}
              </AlertDialogAction>
              <AlertDialogAction>Keep waiting</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SetupPage>
    );
  }

  if (reason === "missing") {
    return (
      <SetupPage
        footer={<SetupFooter back={false} next="off" />}
        hero={<PackedFolder />}
        // copy: neil
        subtitle={`If you moved or renamed it, update the location so ${APP_NAME} can access it.`}
        // copy: neil
        title="Your Instrument folder is missing"
      >
        <div className="mt-8 flex w-140 max-w-full flex-col">
          <FolderLocation
            changeLabel="Update"
            dim
            onChange={onFind}
            path={lost.path}
          />
        </div>
      </SetupPage>
    );
  }

  if (reason === "refused") {
    return (
      <SetupPage
        footer={
          <SetupFooter
            back={false}
            label="Choose Folder…"
            onContinue={onFind}
            skip={{ label: "Start Over", onClick: onStartOver }}
          />
        }
        hero={<PackedFolder />}
        subtitle={`${APP_NAME} can’t keep your ${APP_NAME} folder there anymore. Choose a new place for it.`}
        title="Your Instrument folder can’t stay there"
      >
        <div className="mt-8 flex w-140 max-w-full flex-col">
          <FolderLocation path={lost.path} />
        </div>
      </SetupPage>
    );
  }

  if (reason === "denied") {
    return (
      <SetupPage
        footer={tryAgain}
        hero={<PackedFolder />}
        subtitle={`Your ${computerKind} prevented access. Turn it back on to continue.`}
        title={
          iCloud
            ? `${APP_NAME} needs permission to access your Instrument folder in iCloud`
            : `${APP_NAME} needs permission to access your Instrument folder`
        }
      >
        <div className="mt-8 flex w-140 max-w-full flex-col">
          <FolderLocation dim path={lost.path}>
            {isMacOS() ? (
              <FolderNote
                action={{
                  label: "Open Settings",
                  onClick: () => {
                    void rpcClient.features.openPrivacySettings
                      .call({
                        pane: "FilesAndFolders",
                      })
                      .catch((error: unknown) => {
                        toast.error("Couldn’t open Settings", { cause: error });
                      });
                  },
                }}
                line={`Turn on ${iCloud ? "iCloud Drive" : "access"} for ${APP_NAME} in Privacy & Security › Files & Folders${stillFailing ? ", then press Continue" : ""}.`}
                title={
                  stillFailing
                    ? "Still no access"
                    : `${APP_NAME} couldn’t access the folder`
                }
              />
            ) : (
              stillFailing && (
                <FolderNote
                  line={`Make sure ${APP_NAME} is allowed to open this folder, then press Continue.`}
                  title="Still no access"
                />
              )
            )}
          </FolderLocation>
        </div>
      </SetupPage>
    );
  }

  return (
    <SetupPage
      footer={tryAgain}
      hero={<PackedFolder />}
      subtitle={
        reason === "cloud"
          ? `To save space, your ${computerKind} moved your Instrument folder off this computer. It’s safe ${keptIn}.`
          : `It’s still there, but ${APP_NAME} couldn’t read it just now. Try again in a moment.`
      }
      title={
        reason === "cloud"
          ? "Finding your Instrument folder"
          : `Couldn’t read your ${APP_NAME} folder`
      }
    >
      <div className="mt-8 flex w-140 max-w-full flex-col">
        <FolderLocation dim path={lost.path}>
          {reason === "cloud" && (
            <FolderNote
              // copy: neil
              line={`Check that you’re online and that your ${computerKind} has free space.`}
              title={`${APP_NAME} couldn’t download the folder`}
            />
          )}
          {reason !== "cloud" && stillFailing && (
            <FolderNote
              line="Wait a moment and press Continue again, or use a different folder."
              title={`${APP_NAME} still can’t read it`}
            />
          )}
        </FolderLocation>
        <QuietLink
          label="Use a different folder…"
          onClick={reason === "cloud" ? onStartOver : onFind}
        />
      </div>
    </SetupPage>
  );
}
