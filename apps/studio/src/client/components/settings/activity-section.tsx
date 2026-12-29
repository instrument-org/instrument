import {
  CancelButton,
  DefaultButton,
} from "@/client/components/ui/answer-buttons";
import { openClearBrowsingData } from "@/client/atoms/clear-browsing-data-modal";
import {
  ACTIONS_KEY,
  REQUESTS_KEY,
} from "@/client/components/activity/activity-keys";
import { ClearActivityDialog } from "@/client/components/activity/clear-activity-dialog";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  SettingsCard,
  SettingsPageBody,
  SettingsPageHead,
  SettingsSwitchRow,
} from "@/client/components/settings/settings-layout";
import { Alert } from "@/client/components/ui/alert";
import { Button } from "@/client/components/ui/button";
import { Checkbox } from "@/client/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/client/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { Switch } from "@/client/components/ui/switch";
import { SCREEN_ROUTES } from "@/shared/window/window-href";
import { useOpenGestures } from "@/client/hooks/use-open-target";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { PauseCircleIcon } from "@phosphor-icons/react/PauseCircle";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

/**
 * Settings › Activity: whether the app keeps a history of what the person
 * does in it, whether chats may read it, and clearing it. The history itself
 * is History, a tab of its own.
 */
export function ActivitySection() {
  const queryClient = useQueryClient();
  // A built-in page: a click walks this tab there, as a browser's settings
  // open its history.
  const history = useOpenGestures(
    { href: SCREEN_ROUTES.activity, kind: "screen" },
    { isLink: true },
  );
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const onError = (error: Error) => {
    toast.error("Couldn’t change that setting", { cause: error });
  };
  const setKeep = useMutation(
    rpcClient.preferences.setKeepHistory.mutationOptions({ onError }),
  );
  const setShare = useMutation(
    rpcClient.preferences.setShareActionsWithChats.mutationOptions({
      onError,
    }),
  );
  const isKeeping = preferences?.keepHistory !== false;
  const [stopping, setStopping] = useState(false);
  const [clearing, setClearing] = useState(false);
  const startOver = () => {
    void queryClient.resetQueries({ queryKey: ACTIONS_KEY });
    void queryClient.resetQueries({ queryKey: REQUESTS_KEY });
  };

  return (
    <SettingsPageBody>
      <SettingsPageHead
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" {...settingAnchor("clear-activity")}>
                  Clear history
                  <CaretDownIcon className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={openClearBrowsingData}>
                  Clear Browsing Data…
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    setClearing(true);
                  }}
                >
                  Clear {APP_NAME} History…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              onAuxClick={history.onAuxClick}
              onClick={history.onClick}
              onContextMenu={history.onContextMenu}
              size="sm"
              {...settingAnchor("activity-history")}
            >
              Show history
            </Button>
          </>
        }
        title="History"
      >
        {/* copy: neil */}
        The pages, files and chats you open are saved to your history. Your
        history is private and is stored only on this computer.
      </SettingsPageHead>
      {/* The note and the card are one group, 16px apart, with no labels. */}
      <div className="flex flex-col gap-4">
        {isKeeping ? null : (
          // Centered across its button, where a note's icon stands on its
          // first line.
          <Alert
            className="items-center [&>svg]:mt-0"
            role="status"
            variant="note"
          >
            <PauseCircleIcon />
            <div className="flex items-center gap-3">
              {/* copy: neil */}
              <span className="min-w-0 flex-1">History is turned off.</span>
              <Button
                disabled={setKeep.isPending}
                onClick={() => {
                  setKeep.mutate({ enabled: true });
                }}
                size="sm"
              >
                Turn on
              </Button>
            </div>
          </Alert>
        )}
        <SettingsCard>
          <SettingsSwitchRow
            // copy: neil
            description="History makes it easy to get back to anything you’ve opened and gives chats context for your work."
            title="Save history"
            {...settingAnchor("keep-history")}
          >
            <Switch
              aria-label="Save history"
              checked={isKeeping}
              disabled={setKeep.isPending}
              onCheckedChange={(enabled) => {
                if (enabled) {
                  setKeep.mutate({ enabled });
                } else {
                  setStopping(true);
                }
              }}
            />
          </SettingsSwitchRow>
          <SettingsSwitchRow
            // copy: neil
            description={`Each message you send includes a short list of what you just did in ${APP_NAME}.`}
            title="Share recent activity with chats"
            {...settingAnchor("share-activity")}
          >
            <Switch
              aria-label="Share recent activity with chats"
              checked={preferences?.shareActionsWithChats !== false}
              disabled={setShare.isPending}
              onCheckedChange={(enabled) => {
                setShare.mutate({ enabled });
              }}
            />
          </SettingsSwitchRow>
        </SettingsCard>
      </div>
      <StopKeepingDialog
        onOpenChange={setStopping}
        onStop={async (clear) => {
          await setKeep.mutateAsync({ enabled: false });
          if (clear) {
            try {
              await Promise.all([
                rpcClient.activity.clear.call({
                  changes: true,
                  opened: true,
                  requests: true,
                }),
                rpcClient.history.clear.call({ closedTabs: true }),
              ]);
            } catch (error) {
              toast.error("Couldn’t clear your history", { cause: error });
            }
            startOver();
          }
        }}
        open={stopping}
      />
      <ClearActivityDialog
        onCleared={startOver}
        onOpenChange={setClearing}
        open={clearing}
      />
    </SettingsPageBody>
  );
}

/**
 * Asks before the history stops, saying the two things the person would
 * notice, and clears what is kept only when they tick the box.
 */
function StopKeepingDialog({
  onOpenChange,
  onStop,
  open,
}: {
  onOpenChange: (open: boolean) => void;
  onStop: (clear: boolean) => Promise<void>;
  open: boolean;
}) {
  const [clear, setClear] = useState(false);
  const [isStopping, setStopping] = useState(false);
  const boxId = useId();
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          setClear(false);
        }
        onOpenChange(next);
      }}
      open={open}
    >
      <DialogContent maxWidth="28rem">
        {/* copy: neil */}
        <DialogTitle>Stop saving history?</DialogTitle>
        <DialogDescription>
          New activity won’t be saved. Chats won’t have it for context, and the
          address bar won’t suggest pages you visit.
        </DialogDescription>
        <label className="flex items-center gap-2.5 text-sm" htmlFor={boxId}>
          <Checkbox
            checked={clear}
            id={boxId}
            onCheckedChange={(value) => {
              setClear(value === true);
            }}
          />
          Also clear the history you have
        </label>
        <DialogFooter>
          <CancelButton
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Cancel
          </CancelButton>
          <DefaultButton
            disabled={isStopping}
            onClick={() => {
              setStopping(true);
              void onStop(clear)
                .then(() => {
                  setClear(false);
                  onOpenChange(false);
                })
                .catch((error: unknown) => {
                  // copy: neil
                  toast.error("Couldn’t stop saving history", {
                    cause: error,
                  });
                })
                .finally(() => {
                  setStopping(false);
                });
            }}
            variant="default"
          >
            Stop
          </DefaultButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
