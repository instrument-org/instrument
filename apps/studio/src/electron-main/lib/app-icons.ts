import {
  ACCOUNT_PICTURE_HOST,
  DIRECTORY_ICON_HOST,
  MAC_APP_ICON_HOST,
  OWN_APP_ICON_HOST,
  PUBLIC_PICTURE_HOST,
} from "@instrument-org/shared/app-icon";
import {
  AppSlugSchema,
  pictureVersion,
} from "@instrument-org/workspace/electron";
import { net } from "electron";

import { storeFileOpenIcon, storeFileOpenSvgIcon } from "./app-protocol";
import { createScopedLogger } from "./electron-logger";
import { APP_ICON_SIZE, getMacAppIconUrl } from "./file-open-target";
import * as cacheStore from "./file-open-target/cache-store";
import { againOnNextRun, hostClient } from "./workspace-host-client";

const log = createScopedLogger("AppIcons");

/** A picture the workspace keeps, as it crosses to this process. */
interface KeptPicture {
  bytes: Uint8Array;
  fileName: "icon.png" | "icon.svg";
}

/**
 * The address an app icon or account picture is served from, for the
 * address it is named by (`app-icon.ts` in the shared package): one of the
 * directory's icons, or an icon stored by its bytes. An app's own icon and
 * the picture given to an account are asked of the workspace the first time
 * each is drawn, and kept across launches, so one drawn before is there
 * before the workspace starts and while it isn't answering. Undefined for an
 * address of no such icon, and for one whose icon can't be had where it
 * names no other to draw (`or`).
 */
export async function drawnFrom(address: string): Promise<string | undefined> {
  const url = URL.parse(address);
  const drawn = url && (await drawnAt(url));
  if (drawn) {
    return drawn;
  }
  const or = url?.searchParams.get("or");
  return or ? drawnFrom(or) : undefined;
}

async function drawnAt(url: URL): Promise<null | string> {
  switch (url.hostname) {
    case ACCOUNT_PICTURE_HOST: {
      return workspacePicture(url, (slug) =>
        hostClient().internal.apps.accountPicture({ slug }),
      );
    }
    case DIRECTORY_ICON_HOST: {
      return url.href;
    }
    case MAC_APP_ICON_HOST: {
      return getMacAppIconUrl(decodeURIComponent(url.pathname.slice(1))).catch(
        () => null,
      );
    }
    case OWN_APP_ICON_HOST: {
      return workspacePicture(url, (slug) =>
        hostClient().internal.appStore.findAppIcon({ slug }),
      );
    }
    case PUBLIC_PICTURE_HOST: {
      return publicPicture(url.searchParams.get("address") ?? "");
    }
    default: {
      return null;
    }
  }
}

/** The pictures asked of the workspace this launch, by their address less what stands in for them. */
const asked = new Map<string, Promise<null | string>>();

/**
 * A picture the workspace keeps, by its address, `<slug>/<version>`. A
 * failure is dropped so the next draw asks again.
 */
function workspacePicture(
  url: URL,
  ask: (
    slug: ReturnType<typeof AppSlugSchema.parse>,
  ) => Promise<KeptPicture | undefined>,
): Promise<null | string> {
  const key = `${url.hostname}${url.pathname}`;
  const earlier = asked.get(key);
  if (earlier) {
    return earlier;
  }
  const [slug, version] = url.pathname.slice(1).split("/");
  const pending = (async () => {
    const kept = (await cacheStore.getIcons([key])).get(key)?.value;
    if (kept) {
      return kept;
    }
    const app = AppSlugSchema.safeParse(slug);
    const picture = app.success && (await againOnNextRun(() => ask(app.data)));
    if (!picture) {
      return null;
    }
    const bytes = Buffer.from(picture.bytes);
    const stored = await (picture.fileName === "icon.svg"
      ? storeFileOpenSvgIcon(bytes)
      : storeFileOpenIcon(bytes.toString("base64"), APP_ICON_SIZE));
    // One changed since it was named is drawn, and kept under its own
    // version once it is asked for by that.
    if (stored && pictureVersion(picture) === version) {
      await cacheStore.setIcon(key, stored, undefined);
    }
    return stored;
  })().catch((error: unknown) => {
    log.warn("Couldn't ask the workspace for an icon", { error });
    return null;
  });
  asked.set(key, pending);
  void pending.then((stored) => {
    if (stored === null && asked.get(key) === pending) {
      asked.delete(key);
    }
  });
  return pending;
}

/** Pictures a service shows to anyone, by address, each asked for once a launch. */
const publicPictures = new Map<string, Promise<null | string>>();

function publicPicture(address: string): Promise<null | string> {
  const earlier = publicPictures.get(address);
  if (earlier) {
    return earlier;
  }
  const pending = fetchPicture(address);
  publicPictures.set(address, pending);
  return pending;
}

async function fetchPicture(address: string): Promise<null | string> {
  if (URL.parse(address)?.protocol !== "https:") {
    return null;
  }
  try {
    const response = await net.fetch(address, {
      credentials: "omit",
      signal: AbortSignal.timeout(10_000),
    });
    if (
      !response.ok ||
      response.headers.get("content-type")?.startsWith("image/") !== true
    ) {
      return null;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    return await storeFileOpenIcon(bytes.toString("base64"), APP_ICON_SIZE);
  } catch {
    return null;
  }
}
