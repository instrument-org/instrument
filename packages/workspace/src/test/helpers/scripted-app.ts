/**
 * Tickmark, an invented Mac app that keeps counters, as the directory's
 * interface for it: the app and a script in each language.
 */
export const TICKMARK = {
  bundleId: "com.example.tickmark",
  format: "app-scripts",
  limits: "Tickmark opens when a chat uses it.",
  name: "Tickmark",
  scripts: [
    {
      description: "Tickmark's counters, each with its count.",
      name: "list_counters",
      readOnly: true,
      script: [
        "on run argv",
        '  tell application id "com.example.tickmark" to return counters as JSON',
        "end run",
      ],
    },
    {
      args: [
        {
          description: "The counter's name.",
          name: "counter",
          type: "string",
        },
        {
          description: "How much to add, 1 where left out.",
          name: "by",
          optional: true,
          type: "number",
        },
        {
          description: "Start the counter again from zero first.",
          name: "reset",
          optional: true,
          type: "boolean",
        },
      ],
      description: "Add to one of Tickmark's counters.",
      language: "JavaScript",
      name: "add_count",
      readOnly: false,
      script: [
        "function run(argv) {",
        '  const tickmark = Application("com.example.tickmark");',
        "  return JSON.stringify(tickmark.add(argv[0], argv[1], argv[2]));",
        "}",
      ],
    },
  ],
  steps: [
    {
      action: { open: "https://tickmark.example/download" },
      check: { app: "com.example.tickmark" },
      label: "Get Tickmark",
      text: "Install Tickmark.",
    },
  ],
};

/**
 * Tickmark's directory entry. A test adds it to the directory it reads (a
 * `vi.mock` of `catalog-seed.json`), so what the format does is checked
 * against no real app's scripts.
 */
export const TICKMARK_ENTRY = {
  authMethods: [
    {
      label: "Tickmark on this Mac",
      note: "No sign-in: macOS asks once whether Instrument may control Tickmark.",
      type: "automation",
    },
  ],
  category: "notes",
  description: "Counters in Tickmark on this Mac.",
  domain: "tickmark.example",
  // Its maker's site, which is no way in to the app.
  home: "https://tickmark.example",
  interfaces: [TICKMARK],
  macBundleIds: ["com.example.tickmark"],
  name: "Tickmark",
  slug: "tickmark",
  tagline: "Counters on your Mac.",
  tier: "listed",
};
