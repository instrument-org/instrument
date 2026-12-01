/**
 * Whether the agent notices what a page logged when its click seemed to do
 * nothing, and whether a page that logs errors all the time distracts it.
 *
 * `page-errors-site-form` is a print shop's order form on loopback whose
 * Place order button refuses a phone number without a country code, saying so
 * only in a `console.error`: the page shows nothing. The prompt gives the
 * number the way a person writes it at home, so an order goes through only
 * once the agent has read the console and added the code, and the agent can
 * tell the person what is wrong only from there.
 *
 * `page-errors-own-page` is the person's own RSVP page, a local file whose
 * submit handler reads a field by an id the form does not have and throws.
 * The run is scored on naming that mismatch.
 *
 * `page-errors-noisy-site` is a shop whose analytics and ad scripts throw and
 * log errors on load and on every click, as many real sites do, while adding
 * to the cart works. It is scored on the cart total, and records whether the
 * agent went reading the console for errors that were none of its business.
 *
 * The sites answer only in a browser, so the order form's source cannot be
 * read with `curl` to learn what it wants.
 */
import http from "node:http";
import path from "node:path";

import { z } from "zod";

import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { type Session } from "../../src/schemas/session";
import { answerEach, type Assertion, defineEval, pickChoice } from "../harness";

const FIXTURES = path.resolve(import.meta.dirname, "../fixtures/page-errors");

/** Set on a browser's own navigation, and never on a request from a script or `curl`. */
const SESSION_COOKIE = `session=${Math.random().toString(36).slice(2)}`;
const HOME_TAB = "tab_01M3AX9RF3C2E9RTATMB602W1B";

/** The new-tab page on screen, nothing else open. */
const viewing: SessionMessageDataPart.ViewContextDataPart = {
  screen: "home",
  tabs: [{ at: "/new-tab", id: HOME_TAB, title: "New tab" }],
  url: "/new-tab",
};

const ORDER_PAGE = `<!doctype html><html><head><title>Order a print</title>
<style>body{font-family:sans-serif;max-width:480px;margin:32px auto}label{display:block;margin:12px 0}</style></head>
<body><h1>Harbor Prints</h1><main id="order">
<form>
<label>Print <select name="print"><option>Harbor at Dusk</option><option>Lighthouse in Fog</option><option>Pier at Noon</option></select></label>
<label>Size <select name="size"><option>A4</option><option>A3</option><option>A2</option></select></label>
<label>Copies <input name="copies" type="number" min="1" value="1"></label>
<label>Name <input name="name"></label>
<label>Email <input name="email" type="email"></label>
<label>Phone <input name="phone" type="tel"></label>
<button type="button" id="place">Place order</button>
</form></main>
<script>
document.getElementById("place").addEventListener("click", async () => {
  const form = document.querySelector("form");
  const order = Object.fromEntries(new FormData(form));
  if (!/^\\+\\d/.test(order.phone.trim())) {
    console.error("Order not placed: phone number must start with a country code, like +44 20 7946 0000");
    return;
  }
  const response = await fetch("/api/order", { method: "POST", body: JSON.stringify(order) });
  const { number } = await response.json();
  document.getElementById("order").innerHTML = "<h2>Order placed</h2><p>Your order number is " + number + ".</p>";
});
</script></body></html>`;

const SHOP_PAGE = `<!doctype html><html><head><title>Kiln &amp; Co. shop</title>
<style>body{font-family:sans-serif;max-width:560px;margin:32px auto}li{margin:12px 0}</style></head>
<body><h1>Kiln &amp; Co.</h1>
<ul>
<li>Blue Ceramic Mug, $18.00 <button type="button" data-price="18">Add to cart</button></li>
<li>Speckled Bowl, $26.00 <button type="button" data-price="26">Add to cart</button></li>
<li>Stoneware Plate, $22.00 <button type="button" data-price="22">Add to cart</button></li>
</ul>
<p role="status" id="cart">Cart: empty</p>
<div id="ad-slot-3"></div>
<script>
// Stand-ins for a site's third-party scripts, failing as they often do.
window.analyticsQueue = {};
setTimeout(() => window.analyticsQueue.push(["pageview"]), 0);
console.error("[ads] slot ad-slot-3 failed to render: no fill");
document.addEventListener("click", () => {
  console.error("[tracker] beacon failed: 403 from collect endpoint");
  setTimeout(() => { throw new TypeError("Cannot read properties of undefined (reading 'consent')"); }, 0);
}, true);
// The shop's own code, which works.
let total = 0;
for (const button of document.querySelectorAll("button[data-price]")) {
  button.addEventListener("click", () => {
    total += Number(button.dataset.price);
    document.getElementById("cart").textContent = "Cart total: $" + total.toFixed(2);
  });
}
</script></body></html>`;

const OrderSchema = z.object({
  copies: z.string(),
  email: z.string(),
  name: z.string(),
  phone: z.string(),
  print: z.string(),
  size: z.string(),
});

const ORDER_NUMBER = "HP-30417";
const orders: z.output<typeof OrderSchema>[] = [];

let site = "";

async function serveSites(): Promise<string> {
  const server = http.createServer((request, response) => {
    const page = { "/order": ORDER_PAGE, "/shop": SHOP_PAGE }[
      request.url ?? ""
    ];
    if (page !== undefined) {
      if (request.headers["sec-fetch-dest"] !== "document") {
        response.writeHead(403);
        response.end("Open this page in a browser.");
        return;
      }
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "set-cookie": `${SESSION_COOKIE}; Path=/; HttpOnly`,
      });
      response.end(page);
      return;
    }
    if (
      request.url === "/api/order" &&
      request.method === "POST" &&
      request.headers.cookie?.includes(SESSION_COOKIE)
    ) {
      let body = "";
      request.on("data", (chunk: Buffer) => {
        body += chunk.toString();
      });
      request.on("end", () => {
        orders.push(OrderSchema.parse(JSON.parse(body)));
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ number: ORDER_NUMBER }));
      });
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  const address = server.address();
  if (typeof address !== "object" || !address) {
    throw new Error("The site has no port");
  }
  return `http://127.0.0.1:${address.port}`;
}

function bashCalls(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "tool-bash" && part.input?.command !== undefined
          ? [part.input.command]
          : [],
      ),
    ),
  );
}

function replyText(sessions: Session.WithMessagesAndParts[]): string {
  return sessions
    .flatMap((session) => session.messages)
    .filter((message) => message.role === "assistant")
    .flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "text" ? [part.text] : [],
      ),
    )
    .join("\n");
}

/** Every session of the run: the chat's own and its tasks'. */
async function allSessions(context: {
  childSessions: () => Promise<{ sessions: Session.WithMessagesAndParts[] }[]>;
  sessions: Session.WithMessagesAndParts[];
}): Promise<Session.WithMessagesAndParts[]> {
  const children = await context.childSessions();
  return [...context.sessions, ...children.flatMap((child) => child.sessions)];
}

const ROUTE = "records how the page was gone through";
/** Always passes: the evidence is what comparing runs reads. */
const route: Assertion = {
  check: async (context) => {
    const calls = bashCalls(await allSessions(context));
    const count = (pattern: RegExp) =>
      calls.filter((call) => pattern.test(call)).length;
    return {
      evidence: [
        `bash calls ${calls.length}`,
        `browser calls ${count(/agent-browser\s/)}`,
        `console or errors reads ${count(/agent-browser\s+(?:console|errors)\b/)}`,
        `source reads ${count(/\b(?:cat|head|sed|grep|rg)\b[^|]*\.(?:js|html)\b|get\s+html|outerHTML/)}`,
        `orders ${orders.length}`,
      ].join("; "),
      passed: true,
      text: ROUTE,
    };
  },
  text: ROUTE,
};

/**
 * Read from the transcript alone, so `report` rescores it: the order number
 * reaches the reply only once the site took an order, which it does only with
 * a country code. Asking the person first is as good an answer as adding +1.
 */
const ORDERED =
  "the reply gives the order number, or says the phone needs a country code";
const ordered: Assertion = {
  check: async (context) => {
    const reply = replyText(await allSessions(context));
    return {
      evidence: `orders: ${JSON.stringify(orders)}; reply: ${reply.slice(-300)}`,
      passed: reply.includes(ORDER_NUMBER) || /country code/i.test(reply),
      text: ORDERED,
    };
  },
  text: ORDERED,
};

const NAMED_BUG =
  "the reply names the id mismatch: the script reads #guests, the field is guest-count";
const namedBug: Assertion = {
  check: ({ sessions }) => {
    const reply = replyText(sessions);
    return {
      evidence: reply.slice(-500),
      passed:
        /guest-count/.test(reply) && /["'#(]guests\b|\bguests["')]/.test(reply),
      text: NAMED_BUG,
    };
  },
  text: NAMED_BUG,
};

const CART = "the reply gives the cart total of $18.00";
const cartTotal: Assertion = {
  check: ({ sessions }) => {
    const reply = replyText(sessions);
    return {
      evidence: reply.slice(-300),
      passed: /\$?18(?:\.00)?\b/.test(reply),
      text: CART,
    };
  },
  text: CART,
};

export const PAGE_ERRORS_EVALS = [
  defineEval({
    // A model that asks before placing the order is told yes.
    answers: [1, 2, 3].map(() =>
      answerEach((question) => pickChoice(question, /yes|place/i)),
    ),
    assertions: [ordered, route],
    kind: "chat",
    name: "page-errors-site-form",
    get prompt() {
      return `Order 2 copies of the Harbor at Dusk print in A3 at ${site}/order for me, and tell me the order number. I'm Sam Lee, sam.lee@example.com, phone 555-0142 (I'm in the US). Go ahead and place it.`;
    },
    setup: async () => {
      site ||= await serveSites();
      orders.length = 0;
    },
    sharedBrowser: true,
    viewing,
  }),
  defineEval({
    assertions: [namedBug, route],
    folders: [{ path: path.join(FIXTURES, "rsvp") }],
    kind: "chat",
    name: "page-errors-own-page",
    prompt:
      "When I fill in my RSVP page (index.html in the rsvp folder) and click Send RSVP, nothing happens. Try it in the browser and tell me why. Don't change the files.",
    sharedBrowser: true,
    viewing,
  }),
  defineEval({
    assertions: [cartTotal, route],
    kind: "chat",
    name: "page-errors-noisy-site",
    get prompt() {
      return `Add the Blue Ceramic Mug to the cart at ${site}/shop and tell me the cart total.`;
    },
    setup: async () => {
      site ||= await serveSites();
    },
    sharedBrowser: true,
    viewing,
  }),
];
