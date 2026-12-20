import {
  CLOUD_SERVICE_HEADER,
  ICLOUD_FILE_HEADER,
  type ICloudFileState,
  type NamedCloudService,
  readCloudServiceHeader,
  readICloudFileHeader,
} from "@/shared/icloud-file";
import { CLOUD_SERVICE_NAMES } from "@instrument-org/workspace/client";
import {
  PICTURE_SIZE_HEADER,
  readPictureSizeHeader,
} from "@/shared/picture-size-header";
import { hostPathOfComputerFileUrl } from "@/client/lib/computer-file-url";
import { useEffect, useState } from "react";

import { useCloudDownloadPercent } from "./use-cloud-downloads";

import { useNearViewport } from "./use-near-viewport";
import { useSyncWait } from "./use-sync-wait";

/**
 * What a card says of a file the origin no longer has. Moved or deleted, it
 * cannot tell which, and "missing" is the word file surfaces use for that.
 */
const FILE_MISSING_LABEL = "Missing";

/** How often a card asks again after a file still on its way from a cloud service. */
export const ICLOUD_RECHECK_MS = 3000;

/**
 * Where a card's file still on its way from a cloud service stands, or
 * `in-cloud` for one kept by name only too large to download before it is
 * opened, which nothing has opened yet.
 */
export type ICloudCardState =
  | "downloading"
  | "in-cloud"
  | "not-synced"
  | "waiting";

/**
 * Why a card's file isn't here to show: on its way from a cloud service
 * (`ICloudCardState`), or `missing`: nothing at its path, and nothing says
 * it is on its way.
 */
export type FileAbsence = ICloudCardState | "missing";

/**
 * What a card says in place of a file's kind while it isn't here: the one
 * place a card's words for an absent file come from. `service` is the one
 * the file is on its way from, which only `waiting` names.
 */
export function fileAbsenceLabel(
  absence: FileAbsence,
  service: NamedCloudService = "icloud-drive",
  /** How much of a downloading file is here, 0 to 100, where the system says (`useFilePresence`). */
  percent?: number,
): string {
  switch (absence) {
    case "downloading":
      return percent === undefined
        ? "Downloading…"
        : `Downloading… ${Math.round(percent)}%`;
    case "in-cloud":
      return "Not downloaded";
    case "missing":
      return FILE_MISSING_LABEL;
    case "not-synced":
      return "Not synced yet";
    case "waiting":
      return `Waiting for ${CLOUD_SERVICE_NAMES[service]}`;
  }
}

/**
 * What a picture in a document says in its place while its file isn't here:
 * the file it was looking for when nothing says it is on its way, else where
 * it stands (`fileAbsenceLabel`).
 */
export function pictureAbsenceLabel(
  absence: FileAbsence,
  name: string,
  service?: NamedCloudService,
): string {
  return absence === "missing"
    ? `Couldn’t find “${name}”`
    : fileAbsenceLabel(absence, service);
}

/**
 * What a toast says when something done to a file failed: that it is still
 * on its way from its service (`fileAbsenceAt`), or, when nothing says so,
 * that it isn't on this computer.
 */
export function fileNotHereLine(
  absent: { absence: FileAbsence; service: NamedCloudService } | undefined,
): string {
  if (absent === undefined) {
    return "Couldn’t find it on this computer";
  }
  const service = CLOUD_SERVICE_NAMES[absent.service];
  switch (absent.absence) {
    case "downloading":
      return `It’s still downloading from ${service}`;
    case "in-cloud":
      return `It isn’t downloaded from ${service} yet`;
    case "not-synced":
    case "waiting":
      return `It hasn’t synced from ${service} yet`;
    case "missing":
      return "Couldn’t find it on this computer";
  }
}

/**
 * Why the file at a computer file url isn't here, asked once, as
 * `useFilePresence` tells it, with the service it is on its way from:
 * `downloading`, `in-cloud` or `waiting` (for one with nothing at its path
 * yet), `missing`, or nothing when it is here or the origin could not be
 * asked. Saying a file has not synced once it has waited long enough is the
 * caller's.
 */
export async function fileAbsenceAt(
  url: string,
  signal: AbortSignal,
): Promise<{ absence: FileAbsence; service: NamedCloudService } | undefined> {
  const found = await findFile(url, signal, true);
  if (found.iCloud !== undefined) {
    return { absence: cardStateOf(found.iCloud), service: found.service };
  }
  return found.isGone === true
    ? { absence: "missing", service: found.service }
    : undefined;
}

/** What a card says of a file in each state the origin tells, short of having waited too long. */
function cardStateOf(
  state: ICloudFileState,
): Exclude<ICloudCardState, "not-synced"> {
  return state === "downloading" || state === "in-cloud" ? state : "waiting";
}

/**
 * Whether the file a card stands for is still where the card says, and how
 * big it is (and a picture's size in pixels) once the origin has said.
 *
 * A transcript is a record of what a reply handed over, so the card stays
 * whatever became of the file; what changes is how it is drawn. The origin is
 * asked with a HEAD request, and only once the card has come near the
 * viewport, so a long transcript costs nothing on open and one bodiless
 * request per card the reader actually reaches. Not a range: no range fits an
 * empty file, which the origin answers with a 416. A 404 is the only answer that
 * means gone: an origin that is down, or a request cut off, says nothing about
 * the file and leaves the card as it was. Asked again when the url changes,
 * which is how a file rewritten since is looked at afresh.
 *
 * A file in iCloud Drive that is not here yet, or is here by name only, is
 * one the origin says is on its way (`ICLOUD_FILE_HEADER`): it is asked
 * after every few seconds while the card is near the viewport, so the card
 * fills in by itself once it lands, and said not to have synced once it has
 * waited long enough (`useSyncWait`).
 */
export function useFilePresence<T extends HTMLElement>(
  url: string | undefined,
): {
  /** Why the file isn't here, while it isn't: what the card says, through `fileAbsenceLabel`. */
  absence?: FileAbsence;
  /** How much of the file is here while it downloads, 0 to 100, where the system says: for `fileAbsenceLabel`. */
  percent?: number;
  /** Where the file stands while it is on its way from a cloud service. */
  iCloud?: ICloudCardState;
  /** The service the file is on its way from, for `fileAbsenceLabel`. */
  service: NamedCloudService;
  /**
   * Whether the file is gone: nothing at its path and nothing says it is on
   * its way. A card stops being a control only then.
   */
  isMissing: boolean;
  /** A picture's size in pixels, where the origin read it from the file's head. */
  pictureSize?: { height: number; width: number };
  ref: React.RefObject<null | T>;
  size?: number;
} {
  const { isNear, ref } = useNearViewport<T>();
  const [found, setFound] = useState<FoundFile & { url?: string }>({
    service: "icloud-drive",
  });
  // How many times the file has been asked after again.
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    if (!isNear || url === undefined) {
      return;
    }
    const controller = new AbortController();
    void findFile(url, controller.signal, asked > 0).then((answer) => {
      if (!controller.signal.aborted) {
        setFound({ ...answer, url });
      }
    });
    return () => {
      controller.abort();
    };
  }, [isNear, url, asked]);

  const isAnswered = url !== undefined && found.url === url;
  const onItsWay = isAnswered ? found.iCloud : undefined;
  useEffect(() => {
    if (!isNear || onItsWay === undefined) {
      return;
    }
    const timer = setInterval(() => {
      setAsked((count) => count + 1);
    }, ICLOUD_RECHECK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [isNear, onItsWay]);
  // A file nothing has opened waits on no one, so it never stops syncing.
  const wait = useSyncWait({
    isOffline: onItsWay === "offline",
    waitingFor:
      onItsWay === undefined || onItsWay === "in-cloud" ? undefined : url,
  });
  let iCloud: ICloudCardState | undefined;
  if (wait === "not-synced") {
    iCloud = "not-synced";
  } else if (onItsWay !== undefined) {
    iCloud = cardStateOf(onItsWay);
  }
  const absence =
    iCloud ?? (isAnswered && found.isGone === true ? "missing" : undefined);
  const percent = useCloudDownloadPercent(
    absence === "downloading" && url !== undefined
      ? hostPathOfComputerFileUrl(url)
      : undefined,
  );
  const isMissing = absence === "missing";
  return {
    ...(absence === undefined ? {} : { absence }),
    ...(iCloud === undefined ? {} : { iCloud }),
    ...(percent === undefined ? {} : { percent }),
    isMissing,
    pictureSize: isAnswered ? found.pictureSize : undefined,
    ref,
    service: isAnswered ? found.service : "icloud-drive",
    size: isAnswered ? found.size : undefined,
  };
}

/** What the origin says of a file: nothing, when it could not be asked. */
interface FoundFile {
  iCloud?: ICloudFileState;
  service: NamedCloudService;
  isGone?: boolean;
  pictureSize?: { height: number; width: number };
  size?: number;
}

async function findFile(
  url: string,
  signal: AbortSignal,
  isAgain: boolean,
): Promise<FoundFile> {
  try {
    const response = await fetch(url, {
      method: "HEAD",
      signal,
      // Asked again only after a file on its way, which the last answer
      // said was not here yet.
      ...(isAgain ? { cache: "no-store" } : {}),
    });
    const length = response.headers.get("content-length");
    const iCloud = readICloudFileHeader(
      response.headers.get(ICLOUD_FILE_HEADER),
    );
    return {
      ...(iCloud === undefined ? {} : { iCloud }),
      service: readCloudServiceHeader(
        response.headers.get(CLOUD_SERVICE_HEADER),
      ),
      isGone: response.status === 404,
      pictureSize: readPictureSizeHeader(
        response.headers.get(PICTURE_SIZE_HEADER),
      ),
      size: response.ok && length !== null ? Number(length) : undefined,
    };
  } catch {
    // Not the file's absence.
    return { service: "icloud-drive" };
  }
}
