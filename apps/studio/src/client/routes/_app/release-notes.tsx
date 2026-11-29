import { SCREENS } from "@/shared/instrument-screens";
import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * What's new's address before it was a page inside Help, so a link or a tab
 * left at it lands there.
 */
export const Route = createFileRoute("/_app/release-notes")({
  beforeLoad: ({ location }) => {
    throw redirect({
      href: `${SCREENS["release-notes"].href}${location.searchStr}`,
      replace: true,
    });
  },
});
