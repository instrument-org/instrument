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
        "ai": "ChatGPT, Gemini, Claude, Grok, Microsoft Copilot, Meta AI, Muse, Perplexity, Gemini Notebook",
        "automation": "Zapier, Make, IFTTT, n8n, Power Automate, RemotePC, TeamViewer, Workato",
        "calendar": "Google Calendar, Calendly, Zoom, Google Meet, Granola, Webex, Apple Calendar, Fathom, Fireflies",
        "cars": "CarGurus, Autotrader, Cars.com, CarMax, Carvana, Ford, Toyota, Chevrolet, Honda Owners",
        "data": "Google Sheets, Airtable, SurveyMonkey, Google Analytics, Google Search Console, Typeform, Jotform, Amplitude, PostHog",
        "design": "Canva, Figma, Adobe, CapCut, Tinkercad, Vimeo, Miro, Adobe Photoshop, Picsart",
        "developer": "Supabase, Vercel, Sentry, Firebase, Google Cloud, Postman, Netlify, Hugging Face, GitHub",
        "entertainment": "YouTube, Netflix, Prime Video, Hulu, Disney+, HBO Max, Peacock, Paramount+, Apple TV",
        "files": "Google Drive, OneDrive, Dropbox, iCloud, Google Photos, Amazon Photos, Flickr, Box, Apple Photos",
        "food": "DoorDash, Uber Eats, Grubhub, Shipt, Kroger, Publix, Safeway, Albertsons, ALDI",
        "games": "Roblox, Steam, Minecraft, Xbox, PlayStation, Nintendo, Epic Games, EA, Battle.net",
        "health": "MyChart, Medicare.gov, UnitedHealthcare, Kaiser Permanente, Aetna, Cigna, Oura, Anthem, Labcorp",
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
        !entry.interfaces.every(({ format }) =>
          ["app-scripts", "computer-settings", "mac-app", "mcp-app"].includes(
            format,
          ),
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
    "8x8",
    "Aaron's",
    "Achievable",
    "Acuity Scheduling",
    "AddEvent",
    "ADT",
    "Air Canada",
    "Aircall",
    "AirData UAV",
    "AirDroid",
    "Alamo",
    "Alchemer",
    "Alignerr",
    "ALLDATA",
    "Allstate Identity Protection",
    "Altruist",
    "Amazon Seller Central",
    "Angi",
    "AnkiHub",
    "Anthropologie",
    "Aplos",
    "AppsFlyer",
    "ArbiterSports",
    "Arduino",
    "Are.na",
    "Arketa",
    "Artwork Archive",
    "Ashby",
    "AstroBin",
    "Atera",
    "athenahealth",
    "Atmos Energy",
    "Auctria",
    "Aura Frames",
    "AutoCAD",
    "AutoZone",
    "Avalara",
    "Avery",
    "Azure DevOps",
    "BambooHR",
    "Barn2Door",
    "Base44",
    "Behance",
    "Benevity",
    "Best Western",
    "Bethesda.net",
    "Better Impact",
    "Betterment",
    "BetterUp",
    "BetterWorld",
    "Big Cartel",
    "BigCommerce",
    "BigTime",
    "BILL",
    "Birdeye",
    "Bitbucket",
    "Bitrise",
    "Blackbaud",
    "Blue Apron",
    "Bluebeam",
    "Bluevine",
    "BoldSign",
    "BoldTrail",
    "BombBomb",
    "Bonusly",
    "Book Creator",
    "BoxCast",
    "Braintree",
    "Brisk Teaching",
    "Buildertrend",
    "BuildingConnected",
    "Buildium",
    "Buy Me a Coffee",
    "CallRail",
    "Candid",
    "Canopy",
    "Card Ladder",
    "Care.com",
    "CareerPlug",
    "Casting Networks",
    "CE Broker",
    "Checkr",
    "Choice Hotels",
    "CitizenShipper",
    "ClickTime",
    "Clio",
    "Clipchamp",
    "CloudResearch Connect",
    "Clover",
    "CLZ",
    "Codecademy",
    "CoderPad",
    "CodeSignal",
    "Composio",
    "Constant Contact",
    "Contentful",
    "Copper",
    "Copyleaks",
    "Cosmos",
    "CourtReserve",
    "CoverageBook",
    "Covidence",
    "Crosslist",
    "Cvent",
    "DailyPay",
    "DartConnect",
    "Data Studio",
    "Databricks",
    "Datadog",
    "Datasite",
    "DCU",
    "Deel",
    "DeleteMe",
    "Demiplane",
    "Destiny Item Manager",
    "Diffit",
    "DigitalOcean",
    "Ditto Music",
    "Docketwise",
    "Doodle",
    "DoorDash Merchant Portal",
    "Dotloop",
    "Double",
    "Dreaming Spanish",
    "Dropbox Sign",
    "Dropmark",
    "dscout",
    "DUPR",
    "DX",
    "EasyPost",
    "Ecwid",
    "eFax",
    "Eklipse",
    "Embark",
    "Emburse",
    "Emma",
    "Everfit",
    "Everlaw",
    "Express Scripts",
    "Facet",
    "Factor",
    "Faire",
    "Farmers Insurance",
    "FastSpring",
    "Fathom Reporting",
    "Fetch Package",
    "Field Nation",
    "Fieldwire",
    "Finale Inventory",
    "Financial Cents",
    "First Citizens Bank",
    "FirstEnergy",
    "Flexport",
    "Flodesk",
    "Flywheel",
    "FollowMyHealth",
    "Fooda",
    "FormAssembly",
    "Frame.io",
    "Freshdesk",
    "Fulcrum",
    "GEDmatch",
    "Genially",
    "GetResponse",
    "Givebutter",
    "Gizmo",
    "Glide Transactions",
    "Glofox",
    "GlossGenius",
    "Glowforge",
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
    "GorillaDesk",
    "GoTo Meeting",
    "GPTZero",
    "Graphite",
    "Guesty",
    "Gumroad",
    "Harness",
    "Harvey",
    "HCP Terraform",
    "healow",
    "Hedgeye",
    "Help Scout",
    "HEY",
    "HiBob",
    "Hipcamp",
    "Hireology",
    "Hive",
    "Holistiplan",
    "Homebase",
    "Homebody",
    "HoneyBook",
    "Hootsuite",
    "Hostaway",
    "Hotjar",
    "HotSchedules",
    "Housecall Pro",
    "Hubdoc",
    "Hubstaff",
    "Human Interest",
    "HumbleFax",
    "I Drive Safely",
    "iconik",
    "iContact",
    "IdleMMO",
    "impact.com",
    "inFlow Inventory",
    "Insightful",
    "Instantly",
    "Instapaper",
    "Instawork",
    "Invoice Simple",
    "Iterable",
    "iTrustCapital",
    "J.Crew",
    "JazzHR",
    "Jobber",
    "JobNimbus",
    "JobTread",
    "JustCall",
    "Justworks",
    "Kaiser Permanente",
    "Kantata",
    "Kartra",
    "Keynote",
    "Kickserv",
    "Kindle Direct Publishing",
    "Kiro",
    "KnowledgeOwl",
    "Ko-fi",
    "Kosmi",
    "Koyfin",
    "Labcorp",
    "Labelbox",
    "LANDR",
    "Laserfiche",
    "Last.fm",
    "Later",
    "LaunchDarkly",
    "LawHub",
    "Lawmatics",
    "LawPay",
    "LendingTree",
    "Levelset",
    "Lightstream",
    "Limble",
    "Link",
    "Linnworks",
    "Local Falcon",
    "Lodgify",
    "Loomly",
    "Loot Studios",
    "Loxo",
    "LSAT Lab",
    "M1",
    "MagicSchool",
    "Mailjet",
    "MaintainX",
    "Mangomint",
    "Manychat",
    "Marq",
    "Medicare.gov",
    "Meltwater",
    "Mercor",
    "Metropolis",
    "Microsoft Azure",
    "Microsoft Forms",
    "Microsoft Loop",
    "Microsoft Planner",
    "Middle Tennessee Electric",
    "Milanote",
    "Mission Lane",
    "Mode",
    "Monarch",
    "Motivosity",
    "Motus",
    "Moultrie Mobile",
    "Moz",
    "MRPeasy",
    "Mudflap",
    "Mural",
    "Muse",
    "Music League",
    "My Health Record",
    "My Music Staff",
    "MyCase",
    "MyChart",
    "mymind",
    "National Car Rental",
    "Nationwide",
    "Nav",
    "Navan",
    "Nearpod",
    "Nectar",
    "Netspend",
    "NetSuite",
    "New Relic",
    "Newsela",
    "Nifty",
    "Ninety",
    "NinjaTrader",
    "Notion Calendar",
    "Novo",
    "Numbers",
    "NuORDER",
    "Nutshell",
    "Oats Overnight",
    "Okta",
    "OKX",
    "Omnisend",
    "OnceHub",
    "Onfleet",
    "OnPay",
    "OnTheClock",
    "OpenDNS",
    "OpenSky",
    "Optery",
    "Option Alpha",
    "Order Desk",
    "Order.co",
    "Outlier",
    "Outreach",
    "Owner.com",
    "PageProof",
    "Pages",
    "PartsTech",
    "PayHOA",
    "Pear Deck",
    "Perpay",
    "PetScreening",
    "PEX",
    "Pictory",
    "Pipeline CRM",
    "Pixieset",
    "Pixpa",
    "PixVerse",
    "Plaid",
    "Plan to Eat",
    "Planbook",
    "Planet Express",
    "Plaud",
    "PlayMetrics",
    "PlaytestCloud",
    "Pluralsight",
    "Podium",
    "Power Automate",
    "Power BI",
    "PracticePanther",
    "PriceLabs",
    "Printful",
    "Procore",
    "Programa",
    "Prolific",
    "Proof",
    "PropStream",
    "Provi",
    "ProWritingAid",
    "Punchpass",
    "Pylon",
    "QR Code Generator",
    "Quartzy",
    "Quest Diagnostics",
    "Qwoted",
    "Rackspace",
    "Raisin",
    "Raken",
    "Rallly",
    "Ravelry",
    "Rebrandly",
    "Redo",
    "Reedsy",
    "Regrid",
    "reMarkable",
    "RemotePC",
    "RentRedi",
    "REsimpli",
    "Respondent",
    "Retell AI",
    "Retool",
    "RevenueCat",
    "Reverb",
    "Rhythm Energy",
    "RightCapital",
    "RingCentral",
    "Roll20",
    "Roofr",
    "Rosh Review",
    "RSS.com",
    "Ryanair",
    "Salesforce",
    "Salesloft",
    "Samsung Food",
    "Savee",
    "Scholarships.com",
    "Scholarships360",
    "Scholastica",
    "SchoolAI",
    "Schoox",
    "Screencast",
    "Screencastify",
    "Scribbr",
    "Seesaw",
    "Sellbrite",
    "sellerboard",
    "SendCutSend",
    "SendGrid",
    "Sensor Tower",
    "ServiceTitan",
    "ShipBob",
    "ShipHero",
    "ShipMonk",
    "ShippingEasy",
    "ShipStation",
    "ShootProof",
    "SimpleLogin",
    "SimpleMMO",
    "SimpliSafe",
    "Skillshare",
    "SkySlope",
    "SlickText",
    "Sling Scheduling",
    "SmartDraw",
    "Smartlead",
    "Smartling",
    "Smartwaiver",
    "Smokeball",
    "Smore",
    "SmugMug",
    "Snov.io",
    "Snowflake",
    "Sophia Learning",
    "Sound Alerts",
    "Spark Hire",
    "Spectora",
    "SportsRecruits",
    "SpotGamma",
    "SpotOn",
    "Sprout Social",
    "Stampli",
    "Stamps.com",
    "Standard Notes",
    "Stessa",
    "Studio Designer",
    "Sudowrite",
    "SugarWOD",
    "SuiteDash",
    "Survey Junkie",
    "Tableau",
    "Tailor Brands",
    "TalkAbroad",
    "Tapcheck",
    "Taskrabbit",
    "tawk.to",
    "TaxDome",
    "TaxJar",
    "Teal",
    "TeamLinkt",
    "TeamViewer",
    "Text Request",
    "The Institutes",
    "The Princeton Review",
    "The Sculpt Society",
    "theCut",
    "Thrive Market",
    "TIAA",
    "Ticket Tailor",
    "Timely",
    "Toast",
    "Tock",
    "Toggl Track",
    "Towbook",
    "Tractor Supply",
    "Tradervue",
    "TradeZella",
    "TrainingPeaks",
    "Trainual",
    "Trakt",
    "Transistor",
    "Travelers",
    "Treering",
    "TripLog",
    "Tripo",
    "Truckstop",
    "TrueCoach",
    "Trust & Will",
    "TuneCore",
    "Turkish Airlines",
    "Turno",
    "TutorBird",
    "Uber Eats Manager",
    "Unbounce",
    "Uniswap",
    "UnitedHealthcare",
    "US Mobile",
    "Userlytics",
    "UserTesting",
    "UTR Sports",
    "Veeqo",
    "Vendoo",
    "Veo Sports",
    "ViralSweep",
    "Vonage",
    "Waitwhile",
    "Warby Parker",
    "Watch Duty",
    "Wealthfront",
    "WeatherFront",
    "WeatherWise",
    "Weave",
    "Wegmans",
    "Westlaw",
    "WhatConverts",
    "Wildgrain",
    "Winston AI",
    "Wispr Flow",
    "Wodify",
    "Wonolo",
    "Workable",
    "Workato",
    "Workflowy",
    "Workiva",
    "Workiz",
    "Wrapbook",
    "Wufoo",
    "Xcel Energy",
    "Yelp for Business",
    "YouMail",
    "ZAGG",
    "ZayZoon",
    "Zen Planner",
    "Zendesk",
    "ZenMaid",
    "Zite",
    "Zocdoc",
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
