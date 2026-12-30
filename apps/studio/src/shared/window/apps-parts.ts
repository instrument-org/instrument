import {
  APP_CATEGORIES,
  APP_CATEGORY_IDS,
  type AppCategory,
} from "@instrument-org/shared/app-directory";

/** The Apps page's lists that are pages of their own, beside its categories. */
const APPS_LISTS = { ready: "Ready to set up", yours: "Your apps" } as const;

/**
 * A page under Apps: one category of the directory, everything ready to set
 * up, or the person's own apps. The Apps page with none is its first page.
 */
export type AppsPart = AppCategory | keyof typeof APPS_LISTS;

/** The search parameter of the Apps address that names a part. */
const PART_PARAM = "show";

function isCategory(value: string): value is AppCategory {
  return APP_CATEGORY_IDS.some((id) => id === value);
}

/** The part a value of the Apps address names, when it names one. */
export function appsPartOf(
  value: null | string | undefined,
): AppsPart | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  if (value === "ready" || value === "yours") {
    return value;
  }
  return isCategory(value) ? value : undefined;
}

/** The part an Apps address is at. */
export function appsPartOfHref(href: string): AppsPart | undefined {
  try {
    return appsPartOf(
      new URL(href, "http://tabs").searchParams.get(PART_PARAM),
    );
  } catch {
    return undefined;
  }
}

/** What a part is called: its heading, its tab and its place in the location bar. */
export function appsPartLabel(part: AppsPart): string {
  if (part === "ready" || part === "yours") {
    return APPS_LISTS[part];
  }
  return APP_CATEGORIES.find(({ id }) => id === part)?.label ?? part;
}

/** The categories work and home share, which lead the page. */
const SHARED: AppCategory[] = ["mail", "calendar", "notes"];
/** The categories that are mostly a person's own. */
const PERSONAL: AppCategory[] = [
  "ai",
  "files",
  "passwords",
  "money",
  "health",
  "shopping",
  "travel",
  "food",
  "entertainment",
  "games",
  "social",
  "home",
  "cars",
  "life",
];

/**
 * The directory's categories as the Apps page groups its shelves: what work
 * and home share, then Personal, then Business, which takes every category
 * the first two do not name.
 */
export function appCategoryGroups(
  categories: readonly AppCategory[] = APP_CATEGORY_IDS,
): { categories: AppCategory[]; label: string }[] {
  const has = (id: AppCategory) => categories.includes(id);
  return [
    { categories: SHARED.filter(has), label: "Work & productivity" },
    { categories: PERSONAL.filter(has), label: "Personal" },
    {
      categories: categories.filter(
        (id) => !SHARED.includes(id) && !PERSONAL.includes(id),
      ),
      label: "Business",
    },
  ].filter((group) => group.categories.length > 0);
}
