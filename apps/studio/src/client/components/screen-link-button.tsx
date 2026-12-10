import { useScreenLink } from "@/client/hooks/use-screen-link";
import { type ReactNode } from "react";

/**
 * A page of the app's own named in words, as a button that is a link to it
 * (`useScreenLink`): `open` is what a plain click does, and a middle or
 * Cmd-click opens it in a tab of its own, as any link does.
 */
export function ScreenLinkButton({
  children,
  className,
  href,
  open,
  title,
}: {
  children: ReactNode;
  className?: string;
  href: string;
  open?: () => void;
  /** What a bookmark or a drag of the link is called. */
  title: string;
}) {
  const link = useScreenLink(href, { ...(open && { open }), title });
  return (
    <button className={className} {...link} type="button">
      {children}
    </button>
  );
}
