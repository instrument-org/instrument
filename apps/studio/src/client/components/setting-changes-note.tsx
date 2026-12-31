import { rpcClient } from "@/client/rpc/client";
import { type SessionMessageDataPart } from "@instrument-org/workspace/client";
import { GearSixIcon } from "@phosphor-icons/react/GearSix";
import { useQuery } from "@tanstack/react-query";
import { useContext, useState } from "react";

import {
  ChangeCard,
  ChangeRow,
  SHOWN_ROWS,
  useChangeCardUndo,
} from "./change-card";
import { type ChangesCard } from "./project-changes-card";
import { settingsHrefOf } from "./settings/settings-href";
import { WindowContext } from "./window/context";

/**
 * The settings a turn changed, as a card under the reply: each setting with
 * its value before and after, opening its row in Settings. Undo puts back
 * whatever still stands as the turn left it.
 */
export function SettingChangesNote({
  card,
  changes,
  device,
  left: leftBefore,
  undone: undoneBefore = false,
}: {
  /** Where the card is, for its Undo to mark it undone on every device. */
  card?: ChangesCard;
  changes: SessionMessageDataPart.SettingChange[];
  /** The computer they were set on. */
  device?: SessionMessageDataPart.SettingChangesDataPart["device"];
  /** What that Undo left as the turn set it, by id. */
  left?: readonly string[];
  /** Undone already, by this device or another. */
  undone?: boolean;
}) {
  const appWindow = useContext(WindowContext);
  const [expanded, setExpanded] = useState(false);
  // Read again when a preference or the workspace's own setting changes, and
  // once for each card.
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const { data: suggestsNextMessage } = useQuery(
    rpcClient.workspace.settings.live.suggestNextMessage.experimental_liveOptions(),
  );
  const { data: values } = useQuery(
    rpcClient.workspace.settings.values.queryOptions({
      input: { device, ids: changes.map(({ id }) => id) },
      queryKey: [
        "setting-values",
        preferences,
        suggestsNextMessage,
        changes,
        device,
      ],
    }),
  );
  const { left, undo, undone, undoing } = useChangeCardUndo({
    call: (again) =>
      rpcClient.workspace.settings.undoChanges.call({
        ...(card && { card }),
        changes: again
          ? changes.filter(({ id }) => again.includes(id))
          : changes,
        device,
      }),
    leftBefore,
    said: {
      kept: "Any that changed since were left as they are.",
      // None still stood, or the person didn't keep the displays' old ones.
      none: "Your settings weren’t changed",
      title: "Your settings are back the way they were",
    },
    undoneBefore,
  });
  // Zoom is not among the preferences, so what stands may be stale for it;
  // the undo itself checks again.
  const standing =
    !!values &&
    changes.some(
      (change) =>
        change.undoable !== false &&
        values[change.id] === change.after.value &&
        (!undone || left.includes(change.id)),
    );
  const elsewhere = values === null ? " on another computer" : "";
  const shown = expanded ? changes : changes.slice(0, SHOWN_ROWS);

  return (
    <ChangeCard
      heading={
        changes.length === 1
          ? `Changed a setting${elsewhere}`
          : `Changed ${changes.length.toString()} settings${elsewhere}`
      }
      hidden={changes.length - shown.length}
      icon={GearSixIcon}
      onShowMore={() => {
        setExpanded(true);
      }}
      slot="setting-changes"
      {...(standing && {
        undo: {
          busy: undoing,
          onUndo: () => {
            void undo();
          },
        },
      })}
      undone={undone && !standing}
    >
      {shown.map((change) => {
        const { link } = change;
        const isBack = undone && !left.includes(change.id);
        const href =
          link === undefined
            ? undefined
            : settingsHrefOf({ setting: link.split("/").at(-1) ?? "" });
        return (
          <ChangeRow
            key={change.id}
            lines={[
              {
                key: "value",
                words: `${change.before.label} → ${change.after.label}`,
              },
            ]}
            name={change.title}
            {...(appWindow &&
              values !== null &&
              href !== undefined && {
                opens: {
                  href,
                  open: () => {
                    appWindow.openScreen(href);
                  },
                  title: change.title,
                },
              })}
            quiet={isBack}
            struck={isBack}
          />
        );
      })}
    </ChangeCard>
  );
}
