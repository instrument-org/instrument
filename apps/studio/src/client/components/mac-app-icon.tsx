import { GenericAppIcon } from "@/client/components/icons/generic-app-icon";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";

/**
 * The address of a Mac app's own icon, by the name the app goes by; none
 * while it loads, off macOS, or where no app goes by it.
 */
export function useMacAppIconUrl(app: string): string | undefined {
  const icon = useQuery({
    ...rpcClient.mac.appIcon.queryOptions({ input: { app } }),
    staleTime: Number.POSITIVE_INFINITY,
  });
  return icon.data?.url ?? undefined;
}

/**
 * A Mac app's own icon, by the name a permission card or Settings shows it
 * by; the app glyph where it has none (`useMacAppIconUrl`).
 */
export function MacAppIcon({ app }: { app: string }) {
  const url = useMacAppIconUrl(app);
  return url ? (
    <img alt="" className="size-6" draggable={false} src={url} />
  ) : (
    <GenericAppIcon className="size-6 text-muted-foreground" />
  );
}
