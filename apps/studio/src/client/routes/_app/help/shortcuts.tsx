import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { ShortcutGuideList } from "@/client/components/studio-modals/shortcut-guide-modal";
import { BarSearchField } from "@/client/components/window/bar-search-field";
import { InRow } from "@/client/components/window/row-slots";
import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";

/** Every keyboard shortcut as a page inside Help, the guide ⌘/ opens over the window. */
export const Route = createFileRoute("/_app/help/shortcuts")({
  component: RouteComponent,
  head: () => ({
    meta: [{ title: "Keyboard shortcuts" }],
  }),
});

function RouteComponent() {
  const [query, setQuery] = useState("");
  const pageRef = useRef<HTMLDivElement>(null);
  return (
    <div
      className="h-full overflow-y-auto scroll-fade-y"
      data-find-surface
      {...{ [FOLLOWS_SLIDE]: 768 }}
      ref={pageRef}
    >
      <InRow slot="tail">
        <BarSearchField
          anchor={pageRef}
          autoFocus
          onChange={setQuery}
          placeholder="Search shortcuts"
          value={query}
        />
      </InRow>
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-12 @xl/app-content:px-6 @5xl/app-content:px-8 @5xl/app-content:pt-14">
        <h1 className="pb-3 font-serif text-3xl leading-10 font-normal">
          Keyboard shortcuts
        </h1>
        <div className="@container -mx-3 pt-3">
          <ShortcutGuideList query={query} />
        </div>
      </div>
    </div>
  );
}
