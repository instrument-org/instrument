import { ShortcutGuideList } from "@/client/components/studio-modals/shortcut-guide-modal";
import { Input } from "@/client/components/ui/input";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

/** Every keyboard shortcut as a page inside Help, the guide ⌘/ opens over the window. */
export const Route = createFileRoute("/_app/help/shortcuts")({
  component: RouteComponent,
  head: () => ({
    meta: [{ title: "Keyboard shortcuts" }],
  }),
});

function RouteComponent() {
  const [query, setQuery] = useState("");
  return (
    <div className="h-full overflow-y-auto scroll-fade-y">
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-12 @xl/app-content:px-6 @5xl/app-content:px-8 @5xl/app-content:pt-14">
        <h1 className="pb-6 font-serif text-3xl leading-10 font-normal">
          Keyboard shortcuts
        </h1>
        <div className="relative">
          <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            className="pl-9"
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            placeholder="Search shortcuts"
            value={query}
          />
        </div>
        <div className="@container -mx-3 pt-3">
          <ShortcutGuideList query={query} />
        </div>
      </div>
    </div>
  );
}
