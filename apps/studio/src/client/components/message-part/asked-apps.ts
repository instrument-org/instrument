import {
  saidTitle,
  useAppsBySlug,
  useRecordedAppName,
} from "@/client/components/window/apps-by-slug";
import { type AskedApp, splitWay } from "@instrument-org/workspace/client";

/**
 * What a sign-in card calls the apps it was asked for, from what the card's
 * records say and what each is called now: an account named since the card
 * asked goes by its name, one removed since by the name it had.
 */
export function useAskedApps() {
  const drawn = useAppsBySlug();
  const recorded = useRecordedAppName();
  /** The app's name alone, which its account may share with others. */
  const nameOf = (app: { name: string; slug: string }) =>
    drawn.get(app.slug)?.name ?? recorded({ name: app.name });
  return {
    /** One of a card's apps as its title and rows name it. */
    asked: (app: AskedApp): AskedApp => {
      const name = nameOf(app);
      const now = drawn.get(app.slug);
      const title =
        now?.title === undefined || now.isUnnamed ? app.title : now.title;
      return {
        ...(app.another && { another: true }),
        name,
        slug: app.slug,
        ...(title !== undefined && title !== name && { title }),
      };
    },
    nameOf,
    /** What a line about what happened to it calls it. */
    said: (app: { name: string; slug: string }): string => {
      const now = drawn.get(app.slug);
      return now?.title === undefined
        ? recorded({ name: app.name, slug: splitWay(app.slug).app })
        : saidTitle(now);
    },
  };
}
