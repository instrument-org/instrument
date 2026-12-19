import { expect, it } from "vitest";

import { siteAppName, siteNameOfTitles } from "./site-app-name";

it("names an app after the site's own name, its title, or its domain", () => {
  const pages: Parameters<typeof siteAppName>[0][] = [
    { host: "www.g2.com", title: "Business Software Reviews | G2" },
    { host: "www.g2.com", title: "Find the right software" },
    { host: "www.theverge.com", siteName: "The Verge", title: "Tech news" },
    { applicationName: "Figma", host: "www.figma.com", title: "Untitled" },
    { host: "www.amazon.com", siteName: "Amazon.com" },
    { host: "www.amazon.com", title: "Amazon.com: Online Shopping" },
    { host: "github.com", title: "GitHub · Build and ship software" },
    { host: "www.bbc.co.uk", siteName: "   ", title: "BBC - Home" },
    { host: "www.bbc.com", title: "BBC Home - Breaking News" },
    { host: "news.ycombinator.com", title: "Hacker News" },
    {
      host: "shop.example.github.io",
      siteName: "The best place on the whole internet to buy every thing",
    },
    { host: "192.168.1.20", title: "Router" },
  ];
  expect(pages.map((page) => `${page.host} → ${siteAppName(page)}`))
    .toMatchInlineSnapshot(`
      [
        "www.g2.com → G2",
        "www.g2.com → G2",
        "www.theverge.com → The Verge",
        "www.figma.com → Figma",
        "www.amazon.com → Amazon",
        "www.amazon.com → Amazon",
        "github.com → GitHub",
        "www.bbc.co.uk → BBC",
        "www.bbc.com → BBC",
        "news.ycombinator.com → Ycombinator",
        "shop.example.github.io → Example",
        "192.168.1.20 → 192.168.1.20",
      ]
    `);
});

it("names a site by its titles: the site's name in one, else an ending most share, else its domain", () => {
  const sites: [string, string[]][] = [
    ["www.harbor.example", ["Tide Tables · Weather", "Harbor - Moon Phases"]],
    [
      "tides.example",
      [
        "Tide Tables · Harbor Watch",
        "Moon Phases | Harbor Watch",
        "Harbor Watch",
      ],
    ],
    [
      "tides.example",
      [
        "Tide Tables · Harbor Watch",
        "Moon Phases · Harbor Watch",
        "Knots",
        "Charts",
      ],
    ],
    [
      "tides.example",
      ["Tide Tables · Harbor Watch", "Moon Phases · Ship Log", "Knots"],
    ],
    ["tides.example", ["Tide Tables · Harbor Watch"]],
    [
      "tides.example",
      ["Tide Tables · harbor.example", "Moon · harbor.example"],
    ],
    [
      "finalpoint.chat.example",
      ["general | Lighthouse Crew | Chat", "random | Lighthouse Crew | Chat"],
    ],
    ["tides.example", []],
  ];
  expect(
    sites.map(
      ([host, titles]) => `${host} → ${siteNameOfTitles(host, titles)}`,
    ),
  ).toMatchInlineSnapshot(`
    [
      "www.harbor.example → Harbor",
      "tides.example → Harbor Watch",
      "tides.example → Harbor Watch",
      "tides.example → Tides",
      "tides.example → Tides",
      "tides.example → Tides",
      "finalpoint.chat.example → Chat",
      "tides.example → Tides",
    ]
  `);
});
