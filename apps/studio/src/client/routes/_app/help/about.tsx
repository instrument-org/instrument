import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { About } from "@/client/components/settings/about-section";
import { SCREENS } from "@/shared/instrument-screens";
import { createFileRoute } from "@tanstack/react-router";

/** About as a page inside Help: Settings' About cards on the build, its updates and its source. */
export const Route = createFileRoute("/_app/help/about")({
  component: RouteComponent,
  head: () => ({
    meta: [{ title: SCREENS.about.title }],
  }),
});

function RouteComponent() {
  return (
    // The page is worked from its content, which the keys scroll.
    <div
      className="h-full overflow-y-auto scroll-fade-y outline-none"
      {...{ [FOLLOWS_SLIDE]: 768 }}
      data-keyboard-home
      tabIndex={-1}
    >
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-12 @xl/app-content:px-6 @5xl/app-content:px-8 @5xl/app-content:pt-14">
        <h1 className="pb-6 font-serif text-3xl leading-10 font-normal">
          {SCREENS.about.title}
        </h1>
        <About />
      </div>
    </div>
  );
}
