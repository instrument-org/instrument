import {
  APP_CATEGORY_IDS,
  directoryByUse,
} from "@instrument-org/shared/app-directory";
import { group } from "radashi";
import { afterAll, describe, expect, it } from "vitest";

import { stubPlatform } from "../../test/helpers/stub-platform";
import {
  catalogEntryIconApp,
  getAppCatalog,
  isDesktopAppOnly,
} from "./catalog";
import {
  catalogEntryLocalServer,
  catalogOtherWays,
  directoryKeyWay,
} from "./catalog-setups";
import { catalogSignInKind, catalogWayIn } from "./way-in";

// The directory as listed, which is how a Mac reaches it: off the Mac an
// entry reached only through a Mac app is its web app alone, and Apple's
// apps would each count as a site on apple.com.
afterAll(stubPlatform("darwin"));

describe("the Apps page's categories", () => {
  // The page shows each category's first nine. A new row that passes a
  // well-known one pushes it out of view, which this snapshot shows in review.
  it("show these nine first", () => {
    const listed = directoryByUse(getAppCatalog());
    expect(
      Object.fromEntries(
        APP_CATEGORY_IDS.map((category) => [
          category,
          listed
            .filter((entry) => entry.category === category)
            .slice(0, 9)
            .map((entry) => entry.name)
            .join(", "),
        ]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "ai": "ChatGPT, Gemini, Claude, Grok, Microsoft Copilot, Meta AI, Muse, Perplexity, NotebookLM",
        "automation": "Zapier, Make, IFTTT, n8n, Power Automate",
        "calendar": "Google Calendar, Calendly, Zoom, Google Meet, Granola, Webex, Apple Calendar, Fathom, Fireflies",
        "cars": "CarGurus, Autotrader, Cars.com, CarMax, Carvana, Ford, Toyota, Tesla, Chevrolet",
        "data": "Google Sheets, Airtable, SurveyMonkey, Google Analytics, Google Search Console, Typeform, Jotform, Amplitude, PostHog",
        "design": "Canva, Figma, Adobe, CapCut, Tinkercad, Vimeo, Miro, Adobe Photoshop, Picsart",
        "developer": "Supabase, Vercel, Sentry, Firebase, Google Cloud, Postman, Netlify, Hugging Face, GitHub",
        "entertainment": "YouTube, Netflix, Prime Video, Hulu, Disney+, HBO Max, Peacock, Paramount+, Apple TV",
        "files": "Google Drive, OneDrive, Dropbox, iCloud, Google Photos, Amazon Photos, Flickr, Box, Apple Photos",
        "food": "DoorDash, Uber Eats, Grubhub, Shipt, Kroger, Publix, Safeway, Albertsons, ALDI",
        "games": "Roblox, Steam, Minecraft, Xbox, PlayStation, Nintendo, Epic Games, EA, Battle.net",
        "home": "Verizon, AT&T, T-Mobile, Xfinity, Spectrum, Cox, DIRECTV, Consumer Cellular, Mint Mobile",
        "life": "AARP, Ancestry, FamilySearch, Find a Grave, Evite, Paperless Post, Partiful, Luma, SignUpGenius",
        "mail": "Gmail, Slack, Outlook, WhatsApp, Yahoo, AOL Mail, Messenger, Proton, Intercom",
        "marketing": "YouTube Studio, Meta Ads Manager, Meta Business Suite, Mailchimp, Google Ads, TikTok Studio, Klaviyo, Ahrefs, Similarweb",
        "money": "Chase, Bank of America, Stripe, Wells Fargo, Capital One, Citi, U.S. Bank, PNC Bank, Truist",
        "notes": "Notion, Google Docs, Google Slides, Apple Notes, Google Keep, Docusign, Adobe Acrobat, Grammarly, OneNote",
        "passwords": "1Password, Bitwarden, LastPass, Dashlane, NordPass, Proton Pass, Enpass, Okta",
        "research": "Consensus, Firecrawl, Scite, Dovetail, Apify, Wolfram, Bright Data, Browserbase, Oxylabs",
        "sales": "HubSpot, Fiverr, Apollo.io, ZoomInfo, Clay, Close, Attio, Crossbeam, Greenhouse",
        "shopping": "Amazon, Walmart, Target, eBay, Costco, Etsy, Temu, Shein, Sam's Club",
        "social": "Facebook, Instagram, TikTok, Reddit, LinkedIn, Pinterest, Snapchat, Discord, Threads",
        "stores": "Pirate Ship, Shopify, Webflow, Kajabi, Wix, Sanity, Shippo, Framer, Squarespace",
        "tasks": "Asana, monday.com, Trello, Apple Reminders, Todoist, Linear, Google Tasks, ClickUp, Atlassian",
        "travel": "Airbnb, Google Maps, Booking.com, Waze, Expedia, Tripadvisor, KAYAK, Vrbo, Hotels.com",
      }
    `);
  });
});

describe("the directory's sites", () => {
  // An entry reached only through its Mac app names its vendor's domain
  // without claiming the site.
  // An extension row claims no page: it gets no site card or banner on its site.
  const sites = getAppCatalog().filter(
    (entry) =>
      !entry.interfaces.some(({ format }) => format === "extension") &&
      (entry.home !== undefined ||
        !entry.interfaces.every(
          ({ format }) => format === "mac-app" || format === "mcp-app",
        )),
  );
  const withoutWww = (host: string) => host.replace(/^www\./, "");

  /** Each key more than one of the entries has, with the entries that have it. */
  const sharedKeys = (
    entries: typeof sites,
    keyOf: (entry: (typeof sites)[number]) => string,
  ) =>
    Object.entries(group(entries, keyOf)).flatMap(([key, having = []]) =>
      having.length > 1
        ? [`${key}: ${having.map(({ slug }) => slug).join(", ")}`]
        : [],
    );

  it("give no two entries the same domain", () => {
    expect(
      sharedKeys(
        sites.filter((entry) => !entry.homePathOnly),
        (entry) => withoutWww(entry.domain),
      ),
    ).toEqual([]);
  });

  it("give no two entries the same web app", () => {
    expect(
      sharedKeys(sites, (entry) => {
        const home = new URL(entry.home ?? `https://${entry.domain}`);
        return `${withoutWww(home.host)}${home.pathname.replace(/\/$/, "")}`;
      }),
    ).toEqual([]);
  });

  // A row that claims a company's whole domain takes every page on it that no
  // other row's web app names, as Meta Quest on meta.com once took Meta's.
  // These rows are what their domain's front page is, or the account every
  // product on it signs in to, and the others sit on hosts of their own.
  const OWNS_ITS_DOMAIN: Record<string, string> = {
    adobe: "the Adobe account every Adobe product signs in to",
    amazon: "Amazon's store is amazon.com's front page",
    capcut: "CapCut is capcut.com's front page",
    doordash: "DoorDash is doordash.com's front page",
    dropbox: "Dropbox is dropbox.com's front page",
    facebook: "Facebook is facebook.com's front page",
    gap: "Gap's store is gap.com's front page",
    // Its web app is a path, but builds before homePathOnly would skip the
    // row, and Sheets and Slides match by their own paths first.
    "google-docs": "Google Docs is docs.google.com's main product",
    tiktok: "TikTok is tiktok.com's front page",
    "uber-eats": "Uber Eats is ubereats.com's front page",
    yelp: "Yelp is yelp.com's front page",
    youtube: "YouTube is youtube.com's front page",
  };

  it("leave a domain other rows' products share to those products", () => {
    const hostsOf = (entry: (typeof sites)[number]) => [
      withoutWww(entry.domain),
      withoutWww(new URL(entry.home ?? `https://${entry.domain}`).host),
    ];
    expect(
      sites
        .filter(
          (entry) => !entry.homePathOnly && !(entry.slug in OWNS_ITS_DOMAIN),
        )
        .flatMap((entry) => {
          const domain = withoutWww(entry.domain);
          const sharing = sites.filter(
            (other) =>
              other !== entry &&
              hostsOf(other).some(
                (host) => host === domain || host.endsWith(`.${domain}`),
              ),
          );
          return sharing.length === 0
            ? []
            : [`${entry.slug}: ${sharing.map(({ slug }) => slug).join(", ")}`];
        }),
    ).toEqual([]);
  });
});

describe("services past passes missed", () => {
  // Each was missing from the directory once. Append any later pass misses.
  const MISSED = [
    "Acuity Scheduling",
    "ADT",
    "Air Canada",
    "Alamo",
    "Amazon Seller Central",
    "Angi",
    "Anthropologie",
    "Are.na",
    "Artwork Archive",
    "Ashby",
    "Atmos Energy",
    "AutoCAD",
    "AutoZone",
    "Azure DevOps",
    "BambooHR",
    "Behance",
    "Best Western",
    "Betterment",
    "Big Cartel",
    "BigCommerce",
    "BILL",
    "Bitbucket",
    "Blue Apron",
    "Braintree",
    "Buildertrend",
    "Buildium",
    "Buy Me a Coffee",
    "Care.com",
    "Choice Hotels",
    "Clio",
    "Clipchamp",
    "Clover",
    "Codecademy",
    "Constant Contact",
    "Cosmos",
    "Data Studio",
    "Databricks",
    "Datadog",
    "Deel",
    "DigitalOcean",
    "Doodle",
    "DoorDash Merchant Portal",
    "Dotloop",
    "Dropbox Sign",
    "Dropmark",
    "Factor",
    "Faire",
    "Farmers Insurance",
    "FirstEnergy",
    "Flodesk",
    "Frame.io",
    "Freshdesk",
    "Genially",
    "Givebutter",
    "GOAT",
    "GOG",
    "Gong",
    "GoodLinks",
    "Google AdSense",
    "Google Business Profile",
    "Google Forms",
    "Google Maps",
    "Google Merchant Center",
    "Google Tag Manager",
    "Google Voice",
    "Gorgias",
    "GoTo Meeting",
    "Gumroad",
    "Help Scout",
    "HEY",
    "Hipcamp",
    "Homebase",
    "HoneyBook",
    "Hootsuite",
    "Hotjar",
    "Housecall Pro",
    "Instapaper",
    "Invoice Simple",
    "J.Crew",
    "Jobber",
    "Justworks",
    "Keynote",
    "Kindle Direct Publishing",
    "Ko-fi",
    "Last.fm",
    "Later",
    "Manychat",
    "Microsoft Azure",
    "Microsoft Forms",
    "Microsoft Loop",
    "Microsoft Planner",
    "Middle Tennessee Electric",
    "Milanote",
    "Monarch",
    "Moz",
    "Mural",
    "Muse",
    "MyCase",
    "mymind",
    "National Car Rental",
    "Nationwide",
    "NetSuite",
    "New Relic",
    "Notion Calendar",
    "Numbers",
    "Okta",
    "Omnisend",
    "Outreach",
    "Pages",
    "Pixieset",
    "Plan to Eat",
    "Plaud",
    "Power Automate",
    "Power BI",
    "Printful",
    "Procore",
    "ProWritingAid",
    "Ravelry",
    "Reedsy",
    "reMarkable",
    "Retool",
    "Reverb",
    "Ryanair",
    "Salesforce",
    "Salesloft",
    "Savee",
    "ServiceTitan",
    "ShipStation",
    "ShootProof",
    "SimpliSafe",
    "Skillshare",
    "SkySlope",
    "SmugMug",
    "Snowflake",
    "Sprout Social",
    "Standard Notes",
    "Tableau",
    "Taskrabbit",
    "Thrive Market",
    "TIAA",
    "Ticket Tailor",
    "Toast",
    "Toggl Track",
    "Tractor Supply",
    "TrainingPeaks",
    "Trakt",
    "Travelers",
    "Turkish Airlines",
    "Uber Eats Manager",
    "Warby Parker",
    "Wealthfront",
    "Wegmans",
    "Westlaw",
    "Wispr Flow",
    "Workable",
    "Workflowy",
    "Xcel Energy",
    "Yelp for Business",
    "Zendesk",
    "Zoho Books",
    "Zoho CRM",
    "Zoho Mail",
  ];

  it("are all listed", () => {
    const names = new Set(
      getAppCatalog()
        .filter((entry) => entry.tier !== "hidden")
        .map((entry) => entry.name),
    );
    expect(MISSED.filter((name) => !names.has(name))).toEqual([]);
  });
});

describe("the directory's Chrome extensions", () => {
  // The browser runs an extension under its store id, so two rows naming
  // one would both show it as theirs.
  it("are each one row's", () => {
    const ids = getAppCatalog().flatMap((entry) => [
      ...(entry.browserExtension ? [entry.browserExtension.storeId] : []),
      ...entry.interfaces.flatMap(({ storeId }) => (storeId ? [storeId] : [])),
    ]);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("the directory's web apps", () => {
  it("names a web app for every service that has one, so a press never opens a front page", () => {
    // Services with no web app at all: a press opens their page in Instrument.
    const noWebApp = new Set(["enpass", "wispr-flow"]);
    const missing = getAppCatalog()
      .filter(
        (entry) =>
          entry.home === undefined &&
          !noWebApp.has(entry.slug) &&
          !isDesktopAppOnly(entry),
      )
      .map((entry) => entry.slug);
    expect(missing).toEqual([]);
  });
});

describe("the directory's cards", () => {
  // The Apps page, app search and the shell's app names each read every
  // entry's card details, so one entry that throws empties all three.
  it("work out every entry's details without throwing", () => {
    const thrown = getAppCatalog().flatMap((entry) =>
      Object.entries({
        catalogEntryIconApp,
        catalogEntryLocalServer,
        catalogOtherWays,
        directoryKeyWay,
        isDesktopAppOnly,
        wayIn: (shown: typeof entry) => catalogSignInKind(catalogWayIn(shown)),
      }).flatMap(([name, derive]) => {
        try {
          derive(entry);
          return [];
        } catch (error) {
          return [`${entry.slug}: ${name}: ${String(error)}`];
        }
      }),
    );
    expect(thrown).toEqual([]);
  });
});
