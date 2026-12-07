/**
 * Tally, an invented Mac app that keeps counters, as the directory's
 * interface for it: the app and a script in each language.
 */
export const TALLY = {
  bundleId: "com.example.tally",
  format: "app-scripts",
  limits: "Tally opens when a chat uses it.",
  name: "Tally",
  scripts: [
    {
      description: "Tally's counters, each with its count.",
      name: "list_counters",
      readOnly: true,
      script: [
        "on run argv",
        '  tell application id "com.example.tally" to return counters as JSON',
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
      description: "Add to one of Tally's counters.",
      language: "JavaScript",
      name: "add_count",
      readOnly: false,
      script: [
        "function run(argv) {",
        '  const tally = Application("com.example.tally");',
        "  return JSON.stringify(tally.add(argv[0], argv[1], argv[2]));",
        "}",
      ],
    },
  ],
  steps: [
    {
      action: { open: "https://tally.example/download" },
      check: { app: "com.example.tally" },
      label: "Get Tally",
      text: "Install Tally.",
    },
  ],
};

/**
 * Tally's directory entry. A test adds it to the directory it reads (a
 * `vi.mock` of `catalog-seed.json`), so what the format does is checked
 * against no real app's scripts.
 */
export const TALLY_ENTRY = {
  authMethods: [
    {
      label: "Tally on this Mac",
      note: "No sign-in: macOS asks once whether Instrument may control Tally.",
      type: "automation",
    },
  ],
  category: "notes",
  description: "Counters in Tally on this Mac.",
  domain: "tally.example",
  // Its maker's site, which is no way in to the app.
  home: "https://tally.example",
  interfaces: [TALLY],
  macBundleIds: ["com.example.tally"],
  name: "Tally",
  slug: "tally",
  tagline: "Counters on your Mac.",
  tier: "listed",
};
