import { Spinner } from "@/client/components/ui/spinner";

/** What the app waits on the browser for, beside a turning ring. */
export function WebsiteWaitRow({ children }: { children: string }) {
  return (
    <div className="flex items-center justify-center gap-2.5 text-sm text-muted-foreground">
      <Spinner className="size-4.5" delay={0} />
      <span>{children}</span>
    </div>
  );
}
