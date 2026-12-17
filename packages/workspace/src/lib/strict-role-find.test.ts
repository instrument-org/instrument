import type { Protocol } from "devtools-protocol";
import { describe, expect, it } from "vitest";

import { StoreId } from "../schemas/store-id";
import {
  armStrictRoleFind,
  refuseAmbiguousRoleFind,
  roleMatches,
} from "./strict-role-find";

/** An AX node as Chrome answers one, `ax_node` in upstream's tests. */
function axNode(
  role: string,
  name: string,
  backendDOMNodeId: number | undefined,
  ignored = false,
): Protocol.Accessibility.AXNode {
  return {
    ignored,
    name: { type: "computedString", value: name },
    nodeId: `node-${name}`,
    role: { type: "role", value: role },
    ...(backendDOMNodeId === undefined ? {} : { backendDOMNodeId }),
  };
}

const tree = (...nodes: Protocol.Accessibility.AXNode[]) => ({ nodes });

// Upstream's own cases for `find_ax_node_by_role`, read as the names of
// every element it could act on rather than the first.
describe("roleMatches", () => {
  it("matches the browser's computed implicit roles", () => {
    const nodes = [
      axNode("RootWebArea", "Fixture", 1),
      axNode("link", "Services", 42),
      axNode("heading", "Skills", 43),
    ];

    expect(
      roleMatches(nodes, { exact: true, name: "Services", role: "link" }),
    ).toEqual(["Services"]);
    expect(roleMatches(nodes, { exact: false, role: "heading" })).toEqual([
      "Skills",
    ]);
    expect(roleMatches(nodes, { exact: false, role: "document" })).toEqual([
      "Fixture",
    ]);
  });

  it("matches a name case-insensitively and in part, unless exact", () => {
    const nodes = [axNode("heading", "SKILLS", 43)];

    for (const name of ["Skills", "skills", "SKILLS", "kill"]) {
      expect(
        roleMatches(nodes, { exact: false, name, role: "heading" }),
      ).toEqual(["SKILLS"]);
    }
    expect(
      roleMatches(nodes, { exact: true, name: "Skills", role: "heading" }),
    ).toEqual([]);
    expect(
      roleMatches(nodes, { exact: true, name: "SKILL", role: "heading" }),
    ).toEqual([]);
    expect(
      roleMatches(nodes, { exact: true, name: "SKILLS", role: "heading" }),
    ).toEqual(["SKILLS"]);
  });

  it("matches a role case-insensitively, and Chrome's names for ARIA's", () => {
    expect(
      roleMatches([axNode("heading", "Skills", 43)], {
        exact: false,
        role: "Heading",
      }),
    ).toEqual(["Skills"]);
    const logo = [axNode("image", "Logo", 51)];
    expect(roleMatches(logo, { exact: false, role: "img" })).toEqual(["Logo"]);
    expect(roleMatches(logo, { exact: false, role: "image" })).toEqual([
      "Logo",
    ]);
    expect(
      roleMatches([axNode("IframePresentational", "Ad", 52)], {
        exact: false,
        role: "iframe",
      }),
    ).toEqual(["Ad"]);
  });

  it("collapses whitespace in names on both sides", () => {
    const nodes = [axNode("button", " Save   changes ", 52)];

    expect(
      roleMatches(nodes, { exact: true, name: "Save changes", role: "button" }),
    ).toEqual([" Save   changes "]);
    expect(
      roleMatches(nodes, {
        exact: false,
        name: "save  changes",
        role: "button",
      }),
    ).toEqual([" Save   changes "]);
  });

  it("skips ignored nodes and counts only those with a DOM node", () => {
    const nodes = [
      axNode("link", "Services", 1, true),
      axNode("link", "Services", undefined),
      axNode("link", "Services", 0),
    ];

    expect(
      roleMatches(nodes, { exact: true, name: "Services", role: "link" }),
    ).toEqual(["Services"]);
  });

  it("reads a number or boolean name as text, and anything else as none", () => {
    const nodes: Protocol.Accessibility.AXNode[] = [
      { ...axNode("cell", "", 1), name: { type: "computedString", value: 3 } },
      { ...axNode("cell", "", 2), name: { type: "string", value: true } },
      { ...axNode("cell", "", 3), name: { type: "string", value: {} } },
    ];

    expect(roleMatches(nodes, { exact: false, role: "cell" })).toEqual([
      "3",
      "true",
      "",
    ]);
  });
});

describe("a find role's check", () => {
  const sessionId = StoreId.newSessionId();
  const send = { exact: false, name: "Send", role: "button" };
  const sendButtons = tree(
    axNode("button", "Send later", 11),
    axNode("button", "Send", 12),
    axNode("button", "Send feedback", 13),
  );

  it("refuses a tree with more than one match, and says what matched", () => {
    const disarm = armStrictRoleFind(sessionId, { ...send, action: "click" });

    const refusal = refuseAmbiguousRoleFind(
      sessionId,
      "Accessibility.getFullAXTree",
      sendButtons,
    );
    const told = disarm();

    expect(refusal).toEqual({ code: -32_000, message: told?.trimEnd() });
    expect(told).toMatchInlineSnapshot(`
      "\`find role button --name "Send"\` matched 3 elements, so nothing was clicked: "Send later", "Send", "Send feedback". Add \`--exact\` to match the whole name, or take a fresh \`snapshot -i\` and act on a ref.
      "
    `);
  });

  it("passes a tree with one match or none", () => {
    const disarm = armStrictRoleFind(sessionId, {
      action: "click",
      exact: true,
      name: "Send",
      role: "button",
    });

    expect(
      refuseAmbiguousRoleFind(
        sessionId,
        "Accessibility.getFullAXTree",
        sendButtons,
      ),
    ).toBeUndefined();
    expect(disarm()).toBeUndefined();

    const again = armStrictRoleFind(sessionId, { ...send, action: "click" });
    expect(
      refuseAmbiguousRoleFind(
        sessionId,
        "Accessibility.getFullAXTree",
        tree(axNode("link", "Send", 1), axNode("link", "Send later", 2)),
      ),
    ).toBeUndefined();
    expect(again()).toBeUndefined();
  });

  it("checks only the find's own lookup, the first tree while it is armed", () => {
    const disarm = armStrictRoleFind(sessionId, { ...send, action: "click" });

    expect(
      refuseAmbiguousRoleFind(sessionId, "DOM.getDocument", sendButtons),
    ).toBeUndefined();
    expect(
      refuseAmbiguousRoleFind(
        sessionId,
        "Accessibility.getFullAXTree",
        tree(axNode("button", "Send", 12)),
      ),
    ).toBeUndefined();
    expect(
      refuseAmbiguousRoleFind(
        sessionId,
        "Accessibility.getFullAXTree",
        sendButtons,
      ),
    ).toBeUndefined();
    disarm();
  });

  it("checks nothing once disarmed, nor for another session", () => {
    armStrictRoleFind(sessionId, { ...send, action: "click" })();
    expect(
      refuseAmbiguousRoleFind(
        sessionId,
        "Accessibility.getFullAXTree",
        sendButtons,
      ),
    ).toBeUndefined();

    const disarm = armStrictRoleFind(sessionId, { ...send, action: "click" });
    expect(
      refuseAmbiguousRoleFind(
        StoreId.newSessionId(),
        "Accessibility.getFullAXTree",
        sendButtons,
      ),
    ).toBeUndefined();
    disarm();
  });

  it.each([
    {
      advice: "only a ref, when no name is the whole one asked for",
      expected: "Take a fresh `snapshot -i`",
      find: { ...send, name: "Sen" },
    },
    {
      advice: "only a ref, when two names are the whole one",
      expected: "Take a fresh `snapshot -i`",
      find: send,
      nodes: [
        axNode("button", "Send", 1),
        axNode("button", "Send", 2),
        axNode("button", "Send later", 3),
      ],
    },
    {
      advice: "--name, when none was given",
      expected: "Add `--name`",
      find: { exact: false, role: "button" },
    },
  ])("advises $advice", ({ expected, find, nodes }) => {
    const disarm = armStrictRoleFind(sessionId, { ...find, action: "fill" });
    refuseAmbiguousRoleFind(
      sessionId,
      "Accessibility.getFullAXTree",
      nodes === undefined ? sendButtons : tree(...nodes),
    );
    const told = disarm() ?? "";

    expect(told).not.toContain("--exact` to match");
    expect(told).toContain(expected);
  });
});
