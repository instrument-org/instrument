import { rpcClient } from "@/client/rpc/client";
import { type PageAfterSetup } from "@/shared/setup";
import { useQuery } from "@tanstack/react-query";

/** The shared page that opens when setup finishes, or null for none. */
export function usePageAfterSetup(): null | PageAfterSetup {
  const { data } = useQuery(
    rpcClient.setup.live.page.experimental_liveOptions(),
  );
  return data ?? null;
}

/**
 * The shared page that opens when setup finishes: its picture, its title,
 * and a line that says what it is or when it opens.
 */
export function PageAfterSetupCard({
  line,
  page: { picture, title },
}: {
  line: string;
  page: PageAfterSetup;
}) {
  return (
    <div className="mt-8 flex w-full max-w-115 animate-in items-center gap-4 rounded-2xl border bg-setup-tile p-3 text-left shadow-xs fade-in">
      {picture !== null && (
        <img
          alt=""
          className="h-20 w-30 shrink-0 rounded-xl border object-cover object-top"
          src={picture}
        />
      )}
      <div className={picture === null ? "min-w-0 px-2 py-1" : "min-w-0 pr-2"}>
        <p className="line-clamp-2 text-base font-medium text-foreground">
          {title}
        </p>
        <p className="mt-0.5 text-sm text-muted-foreground">{line}</p>
      </div>
    </div>
  );
}
