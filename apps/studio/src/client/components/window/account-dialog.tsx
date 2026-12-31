import { type AppListItem as App } from "@instrument-org/workspace/client";
import {
  CancelButton,
  DefaultButton,
} from "@/client/components/ui/answer-buttons";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Input } from "@/client/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { TabsContent } from "@/client/components/ui/tabs";
import {
  type AccountLook,
  AccountMark,
  accountName,
  isPlain,
} from "@/client/components/window/account-mark";
import { AppIcon } from "@/client/components/window/app-icon";
import { EmojiGrid } from "@/client/components/window/emoji-grid";
import {
  IconGrid,
  MarkTabs,
} from "@/client/components/window/project-mark-picker";
import { ShellContext } from "@/client/components/window/shell-context";
import { InstrumentGlyph } from "@/client/components/wordmark";
import { appMentionToken } from "@/client/lib/app-mention";
import { squarePicture } from "@/client/lib/square-picture";
import { spokenMessage, toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient, type RPCInput } from "@/client/rpc/client";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useContext, useRef, useState } from "react";

type ChosenMark = NonNullable<RPCInput["workspace"]["apps"]["setLook"]["mark"]>;

/** How long an account's name may run, as the workspace takes it. */
export const ACCOUNT_NAME_MAX = 60;

/** The side of a chosen image as it is kept, drawn at 44px at the most. */
const PICTURE_SIDE = 128;

/**
 * An account's name and mark, the same fields for an app with one account as
 * for a service with several.
 */
export function AccountDialog({
  app,
  onOpenChange,
  open,
  serviceIcon,
  serviceSite,
}: {
  app: App;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  serviceIcon: string | undefined;
  serviceSite: string | undefined;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      {/* Mounted only while open, so the fields start from what is saved. */}
      {open ? (
        <AccountForm
          app={app}
          onClose={() => {
            onOpenChange(false);
          }}
          serviceIcon={serviceIcon}
          serviceSite={serviceSite}
        />
      ) : null}
    </Dialog>
  );
}

function AccountForm({
  app,
  onClose,
  serviceIcon,
  serviceSite,
}: {
  app: App;
  onClose: () => void;
  serviceIcon: string | undefined;
  serviceSite: string | undefined;
}) {
  const { name } = app;
  const initial = accountName(app) ?? "";
  const [value, setValue] = useState(initial);
  const [mark, setMark] = useState<ChosenMark>();
  const [failed, setFailed] = useState<string>();
  const [isPicking, setIsPicking] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const shell = useContext(ShellContext);
  const save = useMutation(rpcClient.workspace.apps.setLook.mutationOptions());
  const trimmed = value.trim();
  const isEdited = trimmed !== initial || mark !== undefined;
  const label = trimmed || app.account || name;
  const look = mark === undefined ? app.look : lookOf(mark, app.look);

  const commit = (onSaved: () => void) => {
    if (save.isPending) {
      return;
    }
    if (!isEdited) {
      onSaved();
      return;
    }
    setFailed(undefined);
    save.mutate(
      {
        ...(mark !== undefined && { mark }),
        // Its own name typed back is no name of the person's.
        ...(trimmed !== initial && {
          name: trimmed === app.account ? "" : trimmed,
        }),
        slug: app.slug,
      },
      {
        onError: (error) => {
          setFailed(
            spokenMessage(error, ["BAD_REQUEST"]) ??
              "Couldn’t change the account",
          );
        },
        onSuccess: onSaved,
      },
    );
  };
  const submit = () => {
    commit(onClose);
  };
  const pick = (picked: ChosenMark) => {
    setMark(picked);
    setIsPicking(false);
  };
  const ask = () => {
    setIsPicking(false);
    commit(() => {
      onClose();
      shell?.startChatWith(
        `Find a picture for my ${appMentionToken({
          name: label === name ? name : `${name} · ${label}`,
          slug: app.slug,
        })} account in Instrument`,
      );
    });
  };

  return (
    <DialogContent
      aria-describedby={undefined}
      edits={isEdited ? "unsaved" : undefined}
      maxWidth="28.75rem"
      // The name takes the caret, selected so typing replaces it, where the
      // dialog would give it to the mark.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        nameField.current?.focus();
        nameField.current?.select();
      }}
    >
      <DialogTitle>Edit account</DialogTitle>
      <DialogBody className="flex flex-col gap-4 pt-1">
        <div className="flex items-start gap-3">
          <Popover onOpenChange={setIsPicking} open={isPicking}>
            <PopoverTrigger asChild>
              <button
                aria-label="Choose a mark"
                className="group/mark relative w-fit shrink-0 rounded-xl"
                type="button"
              >
                <span
                  className="block animate-in duration-300 fade-in-0 zoom-in-90 group-hover/mark:opacity-80"
                  key={look.picture ?? look.icon ?? look.emoji ?? "none"}
                >
                  <CurrentMark label={label} look={look} />
                </span>
                <span className="absolute -right-1 -bottom-1 grid size-5.5 place-items-center rounded-full bg-gray-200 text-foreground/70 ring-2 ring-background dark:bg-gray-700">
                  <PencilSimpleIcon className="size-3" />
                </span>
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              className="w-76 p-0"
              side="bottom"
              sideOffset={6}
            >
              <MarkTabs
                initial={
                  look.emoji !== undefined
                    ? "emoji"
                    : look.icon !== undefined
                      ? "icon"
                      : "picture"
                }
                tabs={["picture", "icon", "emoji"]}
              >
                <TabsContent value="picture">
                  <PictureChoices
                    label={label}
                    look={look}
                    onAsk={ask}
                    onPick={pick}
                  />
                </TabsContent>
                <TabsContent value="icon">
                  <IconGrid
                    color={look.color}
                    context={trimmed}
                    onPick={(icon) => {
                      pick({ icon, type: "icon" });
                    }}
                    value={look.icon}
                  />
                </TabsContent>
                <TabsContent value="emoji">
                  <EmojiGrid
                    onPick={(emoji) => {
                      pick({ emoji, type: "emoji" });
                    }}
                  />
                </TabsContent>
              </MarkTabs>
            </PopoverContent>
          </Popover>
          <div className="min-w-0 flex-1">
            <Input
              aria-label="Account name"
              className="h-11 text-base font-medium placeholder:font-normal placeholder:text-muted-foreground/60 md:text-base"
              maxLength={ACCOUNT_NAME_MAX}
              onChange={(event) => {
                setValue(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  submit();
                }
              }}
              placeholder={app.account ?? "Account name"}
              ref={nameField}
              value={value}
            />
            {failed === undefined ? null : (
              <p className="pt-2 text-xs text-destructive" role="alert">
                {failed}
              </p>
            )}
          </div>
        </div>
        <p className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">
          <AppIcon
            icon={serviceIcon}
            name={name}
            site={serviceSite}
            size="sm"
          />
          <span className="truncate">
            {app.account === undefined ? name : `${name} · ${app.account}`}
          </span>
        </p>
      </DialogBody>
      <DialogFooter>
        <CancelButton onClick={onClose} variant="ghost-muted">
          Cancel
        </CancelButton>
        <DefaultButton disabled={save.isPending} onClick={submit}>
          Save
        </DefaultButton>
      </DialogFooter>
    </DialogContent>
  );
}

/** A mark just picked, drawn as it will be once saved. */
function lookOf(mark: ChosenMark, saved: AccountLook): AccountLook {
  const look = { color: saved.color, isChosen: true };
  switch (mark.type) {
    case "emoji": {
      return { ...look, emoji: mark.emoji };
    }
    case "icon": {
      return { ...look, icon: mark.icon };
    }
    case "none": {
      return look;
    }
    case "picture": {
      return { ...look, picture: `data:image/png;base64,${mark.data}` };
    }
  }
}

function CurrentMark({ label, look }: { label: string; look: AccountLook }) {
  return isPlain(look) ? (
    <NoMark />
  ) : (
    <AccountMark face={{ label, look }} size={44} />
  );
}

/** Whether nothing was chosen or found, so the account is marked by its first letter. */
function isLetter({ emoji, icon, picture, site }: AccountLook) {
  return (emoji ?? icon ?? picture ?? site) === undefined;
}

function NoMark() {
  return (
    <span className="block size-11 rounded-xl border border-dashed border-foreground/25" />
  );
}

/** No mark, the one the account has, and two ways to get another. */
function PictureChoices({
  label,
  look,
  onAsk,
  onPick,
}: {
  label: string;
  look: AccountLook;
  onAsk: () => void;
  onPick: (mark: ChosenMark) => void;
}) {
  const fileField = useRef<HTMLInputElement>(null);
  return (
    <>
      <div className="flex gap-2 p-3">
        <Choice
          isOn={isPlain(look)}
          onPick={() => {
            onPick({ type: "none" });
          }}
          words="None"
        >
          <NoMark />
        </Choice>
        {isPlain(look) ? null : (
          <Choice isOn words={isLetter(look) ? "Letter" : "Current"}>
            <CurrentMark label={label} look={look} />
          </Choice>
        )}
      </div>
      <input
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const [file] = event.target.files ?? [];
          event.target.value = "";
          if (file === undefined) {
            return;
          }
          squarePicture(file, PICTURE_SIDE).then(
            (data) => {
              onPick({ data, type: "picture" });
            },
            (error: unknown) => {
              toast.error("Couldn’t use that image", { cause: error });
            },
          );
        }}
        ref={fileField}
        type="file"
      />
      <Way
        icon={<ImageIcon className="size-4 text-muted-foreground" />}
        onClick={() => fileField.current?.click()}
      >
        Choose an image…
      </Way>
      <Way icon={<InstrumentGlyph className="size-4" />} onClick={onAsk}>
        Ask Instrument for a picture
      </Way>
    </>
  );
}

function Choice({
  children,
  isOn,
  onPick,
  words,
}: {
  children: ReactNode;
  isOn: boolean;
  /** None for the one it already has. */
  onPick?: () => void;
  words: string;
}) {
  return (
    <button
      aria-pressed={isOn}
      className="flex w-16 cursor-default flex-col items-center gap-1.5 text-xs text-muted-foreground"
      onClick={onPick}
      type="button"
    >
      <span
        className={cn(
          "grid size-14 place-items-center rounded-xl",
          isOn
            ? "bg-foreground/6 ring-1 ring-foreground/15"
            : "hover:bg-foreground/4",
        )}
      >
        {children}
      </span>
      {words}
    </button>
  );
}

function Way({
  children,
  icon,
  onClick,
}: {
  children: ReactNode;
  icon: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      className="flex h-10 w-full cursor-default items-center gap-2.5 border-t px-4 text-left text-[13px] last:rounded-b-[inherit] hover:bg-foreground/4"
      onClick={onClick}
      type="button"
    >
      {icon}
      {children}
    </button>
  );
}
