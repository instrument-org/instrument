import { displayLocale } from "@/client/lib/display-locale";
import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { Button } from "@/client/components/ui/button";
import { APP_NAME } from "@instrument-org/shared";
import * as React from "react";

import type { FileSystemProps } from "./file-system-types";

type FolderAsks = NonNullable<FileSystemProps["searchResults"]>["asks"];

/**
 * A search that found nothing, and the folders it stepped over, each with a
 * way into it: its Search button opens it, which is when macOS asks about
 * it; one macOS refused goes to System Settings; on Windows the search
 * moves into it.
 */
export function NothingFoundWithAsks({
  asks,
  label,
  onAllowFolder,
  onClearSearch,
  onOpenPrivacySettings,
  onSearchInFolder,
}: {
  asks: FolderAsks;
  label: string;
  onAllowFolder?: FileSystemProps["onAllowFolder"];
  onClearSearch: () => void;
  onOpenPrivacySettings?: FileSystemProps["onOpenPrivacySettings"];
  onSearchInFolder?: FileSystemProps["onSearchInFolder"];
}) {
  const [asking, setAsking] = React.useState<string | null>(null);
  const list = (folders: FolderAsks) =>
    new Intl.ListFormat(displayLocale, { type: "conjunction" }).format(
      folders.map((folder) => folder.name),
    );
  const open = asks.filter((ask) => !ask.refused);
  const refused = asks.filter((ask) => ask.refused);
  return (
    <div
      className="flex size-full flex-col items-center justify-center gap-4 px-6 text-center text-sm text-muted-foreground"
      {...{ [FOLLOWS_SLIDE]: 320 }}
    >
      <p className="max-w-80 wrap-anywhere">{label}</p>
      {open.length > 0 ? (
        <div className="flex flex-col items-center gap-2">
          <p className="max-w-80">
            {list(open)} {open.length === 1 ? "wasn’t" : "weren’t"} searched.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            {open.map((ask) => (
              <Button
                disabled={asking !== null}
                key={ask.hostPath}
                onClick={() => {
                  if (ask.searchIn) {
                    onSearchInFolder?.(ask.path);
                    return;
                  }
                  setAsking(ask.hostPath);
                  void Promise.resolve(onAllowFolder?.(ask.hostPath)).finally(
                    () => {
                      setAsking(null);
                    },
                  );
                }}
                size="sm"
                variant="outline"
              >
                Search {ask.name}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {refused.length > 0 ? (
        <div className="flex flex-col items-center gap-2">
          <p className="max-w-80">
            {APP_NAME} doesn’t have permission to search {list(refused)}.
          </p>
          <Button
            onClick={() => onOpenPrivacySettings?.()}
            size="sm"
            variant="outline"
          >
            {/* oxlint-disable-next-line studio/no-os-words -- refused only on a Mac */}
            Open System Settings
          </Button>
        </div>
      ) : null}
      <Button onClick={onClearSearch} size="sm" variant="outline">
        Clear search
      </Button>
    </div>
  );
}
export function FileSystemEmptyState({
  action,
  label,
}: {
  action?: { label: string; onPress: () => void };
  label: string;
}) {
  return (
    <div
      className="flex size-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground"
      {...{ [FOLLOWS_SLIDE]: 320 }}
    >
      <p className="max-w-80 wrap-anywhere">{label}</p>
      {action ? (
        <Button onClick={action.onPress} size="sm" variant="outline">
          {action.label}
        </Button>
      ) : null}
    </div>
  );
}
