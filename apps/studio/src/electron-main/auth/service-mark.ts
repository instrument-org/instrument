import type { ServiceMark } from "@/electron-main/auth/page";
import {
  directoryIconDataUri,
  directoryIconFor,
  iconDataUri,
} from "@/electron-main/lib/directory-icons";
import { lookOfIcon, measureIconLooks } from "@/electron-main/lib/icon-looks";
import { type SignInPage } from "@instrument-org/workspace/electron";

type SignInService = Extract<SignInPage, { service: unknown }>["service"];

/**
 * The app's mark for the page a sign-in lands on: its own icon, else the
 * directory's for the service it reaches.
 */
export async function serviceMark({
  directory,
  icon,
}: SignInService): Promise<ServiceMark | undefined> {
  if (icon) {
    const bytes = Buffer.from(icon.bytes);
    const { ink } = await lookOfIcon({ bytes, type: icon.fileName });
    return { ink, src: iconDataUri(bytes, icon.fileName) };
  }
  return directory === undefined ? undefined : directoryMark(directory);
}

/** The directory's icon for a service, with its ink as measured when the icon was added. */
export async function directoryMark(
  slug: string,
): Promise<ServiceMark | undefined> {
  const [address, src] = await Promise.all([
    directoryIconFor(slug),
    directoryIconDataUri(slug),
  ]);
  if (address === undefined || src === undefined) {
    return undefined;
  }
  const looks = await measureIconLooks([address]);
  return { ink: looks[address]?.ink ?? null, src };
}
