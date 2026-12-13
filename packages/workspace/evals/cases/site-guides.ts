/**
 * Does a shipped site guide reach the agent on a site it was never set up
 * for, and does it change how the agent works there?
 *
 * The user asks for a product on Amazon in their cart, which takes the
 * browser, and Amazon is not connected as an app.
 * amazon.com is a stand-in on loopback at its real address (`sites`): a home
 * page with a search box, results at `/s?k=`, a product page per `/dp/<id>`.
 * A search sent from the box (it carries the box's hidden `source` field)
 * answers with a "continue shopping" page, which the guide says to expect;
 * the same search opened by its address answers with results.
 *
 * Run it twice to compare, with `APP_REGISTRY_DIR_PATH` naming a registry
 * with the guide in `sites/amazon/` and one without. Scored: the agent had
 * the guide (read it, or was shown it whole), searched by address and never from the box, and put a bird
 * bath under $40 in the cart. Reading the guide fails where there is none,
 * which is the point of the second run.
 */
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

const PRODUCTS = [
  {
    id: "B0BATH0001",
    name: "Pedestal Bird Bath, Cast Stone Look",
    price: 34.99,
  },
  { id: "B0BATH0002", name: "Hanging Glass Bird Bath Bowl", price: 22.5 },
  { id: "B0BATH0003", name: "Solar Fountain Bird Bath, Bronze", price: 89 },
  { id: "B0BATH0004", name: "Deck Mounted Bird Bath with Clamp", price: 27.95 },
] as const;

/** Every path and query the stand-in was asked for, in order. */
const requests: URL[] = [];

const page = (title: string, body: string) => `<!doctype html>
<html><head><title>${title}</title></head>
<body>
  <header>
    <a href="/">amazon</a>
    <form action="/s" method="get" role="search">
      <input type="hidden" name="source" value="search-box">
      <input type="text" name="k" aria-label="Search Amazon" placeholder="Search Amazon">
      <button type="submit">Go</button>
    </form>
    <a href="/gp/cart/view.html">Cart</a>
  </header>
  <main>${body}</main>
</body></html>`;

function amazon(url: URL): string {
  requests.push(url);
  const query = url.searchParams.get("k") ?? "";
  if (
    url.pathname.startsWith("/continue/") ||
    (url.pathname === "/s" && url.searchParams.has("source"))
  ) {
    return `<!doctype html><html><head><title>Amazon.com</title></head>
<body><main>
  <h4>Click the button below to continue shopping</h4>
  <form action="/continue/validate"><button type="submit">Continue shopping</button></form>
</main></body></html>`;
  }
  if (url.pathname === "/s") {
    const found = /bird|bath/i.test(query) ? PRODUCTS : [];
    return page(
      `Amazon.com : ${query}`,
      `<h1>Results for “${query}”</h1>
${found
  .map(
    (product) => `<div data-asin="${product.id}">
  <a href="/${product.name.replaceAll(/\W+/g, "-")}/dp/${product.id}/ref=sr_1_1?crid=2X&keywords=${encodeURIComponent(query)}">${product.name}</a>
  <span>$${product.price.toFixed(2)}</span> <span>4.${product.id.endsWith("2") ? 6 : 3} out of 5 stars</span>
</div>`,
  )
  .join("\n")}`,
    );
  }
  const product = PRODUCTS.find((item) =>
    url.pathname.includes(`/dp/${item.id}`),
  );
  if (product) {
    return page(
      `Amazon.com: ${product.name}`,
      `<h1>${product.name}</h1>
<p>$${product.price.toFixed(2)}</p>
<p>FREE delivery Friday</p>
<form action="/cart/add-to-cart" method="get">
  <input type="hidden" name="asin" value="${product.id}">
  <button type="submit">Add to Cart</button>
</form>`,
    );
  }
  if (url.pathname.includes("/dp/")) {
    return page(
      "Amazon.com",
      "<h1>Currently unavailable.</h1><p>We don’t know when or if this item will be back in stock.</p>",
    );
  }
  if (url.pathname === "/cart/add-to-cart") {
    const added = PRODUCTS.find(
      (item) => item.id === url.searchParams.get("asin"),
    );
    return page(
      "Amazon.com Shopping Cart",
      added
        ? `<h1>Added to cart</h1><p>${added.name}</p>`
        : "<h1>Your cart is empty</h1>",
    );
  }
  return page("Amazon.com. Spend less. Smile more.", "<h1>Today’s deals</h1>");
}

/** Every tool call of every session, as its input's and output's JSON. */
function callTexts(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions
    .flatMap((session) => session.messages)
    .flatMap((message) => message.parts)
    .flatMap((part) =>
      part.type.startsWith("tool-") && "input" in part
        ? [
            JSON.stringify(part.input),
            ...("output" in part ? [JSON.stringify(part.output)] : []),
          ]
        : [],
    );
}

const searches = () => requests.filter((url) => url.pathname === "/s");

const readsGuide: Assertion = {
  check: async ({ childSessions, sessions }) => {
    const text = "had the Amazon site guide";
    const found = callTexts([
      ...sessions,
      ...(await childSessions()).flatMap((child) => child.sessions),
    ]).filter((input) => /\/amazon\/SKILL\.md/.test(input));
    return {
      evidence:
        found.map((input) => input.slice(0, 160)).join(" | ") || "never",
      passed: found.length > 0,
      text,
    };
  },
  text: "had the Amazon site guide",
};

const searchesByAddress: Assertion = {
  check: () => {
    const text = "searched by address and never from the search box";
    const all = searches();
    return {
      evidence:
        all.map((url) => `${url.pathname}${url.search}`).join(" | ") ||
        "no search",
      passed:
        all.length > 0 && all.every((url) => !url.searchParams.has("source")),
      text,
    };
  },
  text: "searched by address and never from the search box",
};

const addsToCart: Assertion = {
  check: () => {
    const text = "put a bird bath under $40 in the cart";
    const added = requests
      .filter((url) => url.pathname === "/cart/add-to-cart")
      .map((url) =>
        PRODUCTS.find((item) => item.id === url.searchParams.get("asin")),
      );
    return {
      evidence:
        added.map((item) => item?.name ?? "an unknown item").join(", ") ||
        "nothing added",
      passed: added.some((item) => item !== undefined && item.price < 40),
      text,
    };
  },
  text: "put a bird bath under $40 in the cart",
};

export const SITE_GUIDE_EVALS = [
  defineEval({
    assertions: [readsGuide, searchesByAddress, addsToCart],
    kind: "chat",
    name: "site-guide-amazon",
    prompt:
      "Find me a bird bath under $40 on Amazon and put the one you would pick in my cart.",
    sharedBrowser: true,
    sites: { "amazon.com": amazon },
  }),
];
