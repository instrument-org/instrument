/* oxlint-disable typescript/switch-exhaustiveness-check -- oxlint's own list of over 160 node types: each switch picks out the few it reads */
import {
  type Context,
  definePlugin,
  defineRule,
  type ESTree,
  type RuleOptionsSchema,
} from "@oxlint/plugins";

/**
 * Bans that describe the shape of the running app. Each one names the
 * replacement, since the agent writing the code cannot otherwise know it.
 */

const noRawAnchor = defineRule({
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type === "JSXIdentifier" && node.name.name === "a") {
          context.report({ messageId: "rawAnchor", node });
        }
      },
    };
  },
  meta: {
    messages: {
      rawAnchor:
        "Raw anchor tags <a> are not allowed in the Electron app. Use the ExternalLink component instead.",
    },
    schema: [],
    type: "problem",
  },
});

const disableDirective = /^\s*(?:oxlint|eslint)-disable(?:-next-line|-line)?\b/;
const disableReason = /\s--\s+\S/;

const disableWithReason = defineRule({
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (
            disableDirective.test(comment.value) &&
            !disableReason.test(comment.value)
          ) {
            context.report({ loc: comment.loc, messageId: "noReason" });
          }
        }
      },
    };
  },
  meta: {
    messages: {
      noReason:
        "A disable says why after ` -- `: `// oxlint-disable-next-line <rule> -- <why this line is the exception>`. Fix what the rule reports instead when there is no reason the rule is wrong here.",
    },
    schema: [],
    type: "problem",
  },
});

/** Every call in `node`, those in functions defined inside it included. */
function callsIn(node: ESTree.Node, found: ESTree.CallExpression[] = []) {
  if (node.type === "CallExpression") {
    found.push(node);
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") {
      continue;
    }
    for (const child of Array.isArray(value) ? value : [value]) {
      if (
        child !== null &&
        typeof child === "object" &&
        typeof (child as { type?: unknown }).type === "string"
      ) {
        callsIn(child as ESTree.Node, found);
      }
    }
  }
  return found;
}

const noInlineStateRef = defineRule({
  create(context) {
    const imported = new Set<string>();
    return {
      ImportDeclaration(node) {
        for (const specifier of node.specifiers) {
          imported.add(specifier.local.name);
        }
      },
      JSXAttribute(node) {
        if (
          node.name.type !== "JSXIdentifier" ||
          node.name.name !== "ref" ||
          node.value?.type !== "JSXExpressionContainer"
        ) {
          return;
        }
        const ref = node.value.expression;
        if (
          ref.type !== "ArrowFunctionExpression" &&
          ref.type !== "FunctionExpression"
        ) {
          return;
        }
        if (!ref.body) {
          return;
        }
        const setter = callsIn(ref.body).find(
          (call) =>
            call.callee.type === "Identifier" &&
            /^set[A-Z]/.test(call.callee.name) &&
            !imported.has(call.callee.name),
        );
        if (setter?.callee.type === "Identifier") {
          context.report({
            data: { setter: setter.callee.name },
            messageId: "inlineStateRef",
            node: ref,
          });
        }
      },
    };
  },
  meta: {
    messages: {
      inlineStateRef:
        "This ref calls {{setter}} and is written inline, so the React Compiler rebuilds it with the JSX around it. Each new ref is called with null and then the element, two state updates in every commit, and enough of them in a row end in React error #185. Make it a const before the return (`const fooRef = (element) => { …; {{setter}}(element); };`), which the compiler memoizes on the setter alone, and pass that.",
    },
    schema: [],
    type: "problem",
  },
});

const oneTooltipProvider = defineRule({
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (
          node.name.type === "JSXIdentifier" &&
          node.name.name === "TooltipProvider"
        ) {
          context.report({ messageId: "tooltipProvider", node });
        }
      },
    };
  },
  meta: {
    messages: {
      tooltipProvider:
        "TooltipProvider should only be declared once at the app root. Do not use it in other components.",
    },
    schema: [],
    type: "problem",
  },
});

// What shows the app's own tooltip over the element it wraps.
const tooltipTriggers = new Set(["ToolbarTooltip", "TooltipTrigger"]);
// Marks that bring a tooltip of their own unless told not to.
const marksWithTooltips = new Set(["Favicon", "PageFavicon"]);

/**
 * The app's tooltip trigger `node` sits on or inside in the same JSX, if any.
 * The tooltip's content is not under the trigger, so the walk stops there.
 */
function enclosingTooltipTrigger(node: ESTree.Node) {
  for (let at = node.parent; at; at = at.parent) {
    if (
      at.type !== "JSXElement" ||
      at.openingElement.name.type !== "JSXIdentifier"
    ) {
      continue;
    }
    const { name } = at.openingElement.name;
    if (name === "TooltipContent") {
      return undefined;
    }
    if (tooltipTriggers.has(name)) {
      return name;
    }
  }
  return undefined;
}

const isIntrinsic = (name: string) => /^[a-z]/.test(name);

/** Whether an element around `node` in the same JSX shows a native title. */
function insideNativeTitle(node: ESTree.Node) {
  for (let at = node.parent; at; at = at.parent) {
    if (
      at.type === "JSXElement" &&
      at.openingElement.name.type === "JSXIdentifier" &&
      isIntrinsic(at.openingElement.name.name) &&
      at.openingElement.attributes.some(
        (attribute) =>
          attribute.type === "JSXAttribute" &&
          attribute.name.type === "JSXIdentifier" &&
          attribute.name.name === "title",
      )
    ) {
      return true;
    }
  }
  return false;
}

const noTitleUnderTooltip = defineRule({
  create(context) {
    return {
      JSXAttribute(node) {
        const element = node.parent;
        if (
          node.name.type !== "JSXIdentifier" ||
          node.name.name !== "title" ||
          element.type !== "JSXOpeningElement" ||
          element.name.type !== "JSXIdentifier" ||
          !(
            isIntrinsic(element.name.name) ||
            tooltipTriggers.has(element.name.name)
          )
        ) {
          return;
        }
        const trigger = enclosingTooltipTrigger(node);
        if (trigger) {
          context.report({
            data: { trigger: `<${trigger}>` },
            messageId: "title",
            node,
          });
        }
      },
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier") {
          return;
        }
        const { name } = node.name;
        if (name === "title") {
          const trigger = enclosingTooltipTrigger(node);
          if (trigger) {
            context.report({
              data: { trigger: `<${trigger}>` },
              messageId: "title",
              node,
            });
          }
          return;
        }
        if (!marksWithTooltips.has(name)) {
          return;
        }
        const isQuiet = node.attributes.some(
          (attribute) =>
            attribute.type === "JSXAttribute" &&
            attribute.name.type === "JSXIdentifier" &&
            attribute.name.name === "hasTooltip" &&
            attribute.value?.type === "JSXExpressionContainer" &&
            attribute.value.expression.type === "Literal" &&
            attribute.value.expression.value === false,
        );
        if (isQuiet) {
          return;
        }
        const around = enclosingTooltipTrigger(node);
        const trigger =
          (around && `<${around}>`) ??
          (insideNativeTitle(node) ? "an element with a title" : undefined);
        if (trigger) {
          context.report({
            data: { mark: name, trigger },
            messageId: "markTooltip",
            node,
          });
        }
      },
    };
  },
  meta: {
    messages: {
      markTooltip:
        "<{{mark}}> shows a tooltip of its own inside {{trigger}}, so two can show at once. Pass hasTooltip={false}; see docs/principles/one-tooltip-at-a-time.md.",
      title:
        "A native title inside {{trigger}} shows beside the app's tooltip. Put what it says in the tooltip, or drop it; see docs/principles/one-tooltip-at-a-time.md.",
    },
    schema: [],
    type: "problem",
  },
});

// Phosphor weights lighter than the app's bold.
const lightWeights = new Set(["light", "regular", "thin"]);

/** The string literals an attribute's value can come to. */
function stringsOf(node: ESTree.Node | null | undefined): string[] {
  if (!node) {
    return [];
  }
  if (node.type === "Literal") {
    return typeof node.value === "string" ? [node.value] : [];
  }
  if (node.type === "JSXExpressionContainer") {
    return node.expression.type === "JSXEmptyExpression"
      ? []
      : stringsOf(node.expression);
  }
  if (node.type === "ConditionalExpression") {
    return [...stringsOf(node.consequent), ...stringsOf(node.alternate)];
  }
  if (node.type === "LogicalExpression") {
    return [...stringsOf(node.left), ...stringsOf(node.right)];
  }
  return [];
}

/**
 * Icons are Phosphor's bold weight, which `ICON_CONTEXT_VALUE` sets for the
 * whole app. So an icon names no
 * lighter weight, and an icon drawn by hand on Phosphor's 256 grid strokes at
 * 24 units, the bold weight's, to sit beside them.
 */
const boldIcons = defineRule({
  create(context) {
    return {
      JSXAttribute(node) {
        if (
          node.name.type === "JSXIdentifier" &&
          node.name.name === "weight" &&
          stringsOf(node.value).some((value) => lightWeights.has(value))
        ) {
          context.report({ messageId: "lightWeight", node });
        }
      },
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "svg") {
          return;
        }
        const attribute = (name: string) => {
          for (const each of node.attributes) {
            if (
              each.type === "JSXAttribute" &&
              each.name.type === "JSXIdentifier" &&
              each.name.name === name
            ) {
              return each;
            }
          }
          return undefined;
        };
        if (!stringsOf(attribute("viewBox")?.value).includes("0 0 256 256")) {
          return;
        }
        const stroke = attribute("strokeWidth");
        const value =
          stroke?.value?.type === "JSXExpressionContainer"
            ? stroke.value.expression
            : stroke?.value;
        if (stroke && value?.type === "Literal" && Number(value.value) !== 24) {
          context.report({ messageId: "strokeWidth", node: stroke });
        }
      },
    };
  },
  meta: {
    messages: {
      lightWeight:
        'Icons are bold (lib/icon-context.ts). Leave weight out, or pass "fill" for an on state.',
      strokeWidth:
        "An icon on Phosphor's 256 grid strokes at 24 units, its bold weight, to match the app's other icons.",
    },
    schema: [],
    type: "suggestion",
  },
});

const noRouterLink = defineRule({
  create(context) {
    return {
      ImportDeclaration(node) {
        if (node.source.value !== "@tanstack/react-router") {
          return;
        }
        for (const specifier of node.specifiers) {
          if (
            specifier.type === "ImportSpecifier" &&
            specifier.imported.type === "Identifier" &&
            specifier.imported.name === "Link"
          ) {
            context.report({ messageId: "routerLink", node: specifier });
          }
        }
      },
    };
  },
  meta: {
    messages: {
      routerLink:
        "TanStack Router's Link is not tab-aware. Use the InternalLink component instead.",
    },
    schema: [],
    type: "problem",
  },
});

/** DOM calls that make or find an element by its tag or a selector. */
const ELEMENT_LOOKUPS = new Set([
  "closest",
  "createElement",
  "getElementsByTagName",
  "matches",
  "querySelector",
  "querySelectorAll",
]);
const webviewTag = /(?:^|[^\w-])webview(?:$|[^\w-])/i;

const noRawWebview = defineRule({
  create(context) {
    return {
      CallExpression(node) {
        const { arguments: args, callee } = node;
        const first = args[0];
        if (
          callee.type === "MemberExpression" &&
          callee.property.type === "Identifier" &&
          ELEMENT_LOOKUPS.has(callee.property.name) &&
          first?.type === "Literal" &&
          typeof first.value === "string" &&
          webviewTag.test(first.value)
        ) {
          context.report({ messageId: "rawWebview", node });
        }
      },
    };
  },
  meta: {
    messages: {
      rawWebview:
        "A browser guest's <webview> belongs to the pool (client/lib/browser-pool.ts). Reach it with getGuest(targetId) or useGuest(targetId), which hand out a GuestHandle only once the guest is ready.",
    },
    schema: [],
    type: "problem",
  },
});

/** The root's attributes that let the pointer pass through every page, which `page-pointer.ts` owns. */
const POINTER_HOLD_ATTRIBUTES = new Set(["data-pressing", "data-tab-held"]);
const ATTRIBUTE_WRITES = new Set([
  "removeAttribute",
  "setAttribute",
  "toggleAttribute",
]);

const noPointerHoldAttribute = defineRule({
  create(context) {
    return {
      CallExpression(node) {
        const { arguments: args, callee } = node;
        const first = args[0];
        if (
          callee.type === "MemberExpression" &&
          callee.property.type === "Identifier" &&
          ATTRIBUTE_WRITES.has(callee.property.name) &&
          first?.type === "Literal" &&
          typeof first.value === "string" &&
          POINTER_HOLD_ATTRIBUTES.has(first.value)
        ) {
          context.report({ messageId: "pointerHoldAttribute", node });
        }
      },
    };
  },
  meta: {
    messages: {
      pointerHoldAttribute:
        "Pages let the pointer pass through holdPointerFromPages (client/lib/page-pointer.ts), which also tells the pages drawn on the body. Written here, a page shown over its slot keeps the state it last read.",
    },
    schema: [],
    type: "problem",
  },
});

/** Whether an expression names a `<webview>`, by the name it is held under. */
const namesWebview = (node: ESTree.Expression | ESTree.Super): boolean =>
  (node.type === "Identifier" && /webview/i.test(node.name)) ||
  (node.type === "MemberExpression" &&
    node.property.type === "Identifier" &&
    /webview/i.test(node.property.name));

/** Whether an expression is `<webview>.style`. */
const isWebviewStyle = (node: ESTree.Node): boolean =>
  node.type === "MemberExpression" &&
  node.property.type === "Identifier" &&
  node.property.name === "style" &&
  namesWebview(node.object);

/** A value that leaves presses to the stylesheet (`""`) or turns them off. */
const leavesPressesOff = (node: ESTree.Node | null | undefined): boolean =>
  node?.type === "Literal" && (node.value === "" || node.value === "none");

const noWebviewPointerEvents = defineRule({
  create(context) {
    const report = (node: ESTree.Node) => {
      context.report({ messageId: "webviewPointerEvents", node });
    };
    return {
      AssignmentExpression(node) {
        const { left, right } = node;
        if (
          left.type === "MemberExpression" &&
          left.property.type === "Identifier" &&
          left.property.name === "pointerEvents" &&
          isWebviewStyle(left.object) &&
          !leavesPressesOff(right)
        ) {
          report(node);
        }
      },
      CallExpression(node) {
        const { arguments: args, callee } = node;
        if (callee.type !== "MemberExpression") {
          return;
        }
        const [first, second] = args;
        // `Object.assign(webview.style, { pointerEvents })`
        if (
          callee.object.type === "Identifier" &&
          callee.object.name === "Object" &&
          callee.property.type === "Identifier" &&
          callee.property.name === "assign" &&
          first !== undefined &&
          isWebviewStyle(first)
        ) {
          for (const arg of args.slice(1)) {
            // `{ … } satisfies Partial<CSSStyleDeclaration>`
            const source =
              arg.type === "TSSatisfiesExpression" ? arg.expression : arg;
            if (source.type !== "ObjectExpression") {
              continue;
            }
            for (const property of source.properties) {
              if (
                property.type === "Property" &&
                property.key.type === "Identifier" &&
                property.key.name === "pointerEvents" &&
                !leavesPressesOff(property.value)
              ) {
                report(property);
              }
            }
          }
          return;
        }
        // `webview.style.setProperty("pointer-events", …)`
        if (
          callee.property.type === "Identifier" &&
          callee.property.name === "setProperty" &&
          isWebviewStyle(callee.object) &&
          first?.type === "Literal" &&
          first.value === "pointer-events" &&
          !leavesPressesOff(second)
        ) {
          report(node);
        }
      },
    };
  },
  meta: {
    messages: {
      webviewPointerEvents:
        'An inline pointer-events on a <webview> overrides the stylesheet that turns presses off while a tab is held or a press may become a drag, and the inherited none a modal layer sets on the body. Leave it to the stylesheet (""), turn presses off ("none"), or show a guest through the pool (showOverSlot), which follows its slot.',
    },
    schema: [],
    type: "problem",
  },
});

const transitionColors = /(?:^|\s)transition-colors(?:\s|$)/;

const noTransitionColors = defineRule({
  create(context) {
    return {
      Literal(node) {
        if (
          typeof node.value === "string" &&
          transitionColors.test(node.value)
        ) {
          context.report({ messageId: "transitionColors", node });
        }
      },
    };
  },
  meta: {
    messages: {
      transitionColors:
        "Color and background never ease: a ramp in front of hover or pressed feedback reads as lag. Drop the class so the change lands on the next paint, or name the properties that really move (transition-[transform], transition-[outline]).",
    },
    schema: [],
    type: "problem",
  },
});

// A class list that floats (`fixed`, or the popover surface) wearing the shared
// ramp's ringed shadow, whose dark-mode hairline is translucent white. A class
// handed to an overlay primitive's content floats too, and `cn` lets its
// shadow replace the primitive's own.
const floatingSurface = /(?:^|\s)(?:fixed|bg-popover)(?:\s|$)/;
const sharedRingShadow = /(?:^|\s)shadow-(?:xs|sm|md|lg|xl|2xl|3xl)(?:\s|$)/;
const floatingContent = /^(?:AlertDialog|Dialog|Popover|Sheet)Content$/;

function isFloatingContentClass(node: ESTree.Node): boolean {
  const attribute = node.parent;
  if (
    attribute?.type !== "JSXAttribute" ||
    attribute.name.type !== "JSXIdentifier" ||
    attribute.name.name !== "className"
  ) {
    return false;
  }
  const element = attribute.parent;
  return (
    element.type === "JSXOpeningElement" &&
    element.name.type === "JSXIdentifier" &&
    floatingContent.test(element.name.name)
  );
}

const noSharedShadowOnFloat = defineRule({
  create(context) {
    return {
      Literal(node) {
        if (
          typeof node.value === "string" &&
          (floatingSurface.test(node.value) || isFloatingContentClass(node)) &&
          sharedRingShadow.test(node.value)
        ) {
          context.report({ messageId: "sharedShadowOnFloat", node });
        }
      },
    };
  },
  meta: {
    messages: {
      sharedShadowOnFloat:
        "This surface floats over other content, and the shared shadow ramp's dark-mode hairline is translucent white outside its edge, so whatever passes beneath shows through it. Use shadow-float-{sm,md,lg}, whose hairline is opaque.",
    },
    schema: [],
    type: "problem",
  },
});

// A float shadow carries the surface's hairline as an opaque ring. A border or
// ring written beside it draws a second line, just inside the first or on top
// of it. A variant's own (`dark:border`, `focus-visible:ring-1`) is a state's
// edge and is left alone, as is a divider on one side (`border-b`).
const floatShadow = /(?:^|\s)shadow-float-(?:sm|md|lg)(?:\s|$)/;
const ownEdge = /(?:^|\s)(?:border|ring|ring-1)(?:\s|$)/;

const noDoubledEdge = defineRule({
  create(context) {
    return {
      Literal(node) {
        if (
          typeof node.value === "string" &&
          floatShadow.test(node.value) &&
          ownEdge.test(node.value)
        ) {
          context.report({ messageId: "doubledEdge", node });
        }
      },
    };
  },
  meta: {
    messages: {
      doubledEdge:
        "shadow-float-{sm,md,lg} already draws this surface's hairline, so a border or ring beside it makes a second line. Drop the border or ring. A surface that keeps a border of its own takes a shadow with no ring: shadow-dialog (the dialogSurface card) or shadow-{xs,sm,md,lg}-soft.",
    },
    schema: [],
    type: "problem",
  },
});

/**
 * A web page in a tab is a guest on the body at the window's page layer,
 * outside the tab's tree, and the tab's frame and every `@container` in it
 * are stacking contexts. So whatever a tab draws in its own tree with a
 * `z-index`, however high, goes under the page, which also takes its presses
 * (docs/architecture/in-app-browser.md). What covers a page leaves the tab's
 * tree: a portaled surface, or `OverPage`.
 */

// Overlay parts that portal what they draw.
const portaledContent =
  /^(?:Popover|Dialog|AlertDialog|Sheet|DropdownMenu|ContextMenu|Select|HoverCard|Tooltip)(?:Primitive\.)?(?:Sub)?Content$/;

const jsxNameOf = (name: ESTree.JSXOpeningElement["name"]): string =>
  name.type === "JSXIdentifier"
    ? name.name
    : name.type === "JSXMemberExpression"
      ? `${jsxNameOf(name.object)}.${name.property.name}`
      : `${name.namespace.name}:${name.name.name}`;

const isPortalElement = (name: string) =>
  name === "OverPage" ||
  /(?:^|\.)\w*Portal$/.test(name) ||
  portaledContent.test(name);

const isCreatePortal = ({ callee }: ESTree.CallExpression) =>
  (callee.type === "Identifier" && callee.name === "createPortal") ||
  (callee.type === "MemberExpression" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "createPortal");

/**
 * Where `element` is drawn, from the JSX around it in the same file: in a
 * portal (a `createPortal` argument, a `*Portal`, an overlay's content,
 * `OverPage`), in a page slot (the element whose ref is one of `slotRefs`),
 * or neither. The nearest one decides.
 */
function placeOf(
  element: ESTree.JSXElement,
  slotRefs: ReadonlySet<string>,
): "portal" | "slot" | undefined {
  let from: ESTree.Node = element;
  for (
    let at: ESTree.Node | null = element.parent;
    at;
    from = at, at = at.parent
  ) {
    if (
      at.type === "CallExpression" &&
      at.callee !== from &&
      isCreatePortal(at)
    ) {
      return "portal";
    }
    if (at.type !== "JSXElement") {
      continue;
    }
    const opening = at.openingElement;
    if (isPortalElement(jsxNameOf(opening.name))) {
      return "portal";
    }
    const ref = opening.attributes.find(
      (attribute) =>
        attribute.type === "JSXAttribute" &&
        attribute.name.type === "JSXIdentifier" &&
        attribute.name.name === "ref",
    );
    if (
      ref?.type === "JSXAttribute" &&
      ref.value?.type === "JSXExpressionContainer" &&
      ref.value.expression.type === "Identifier" &&
      slotRefs.has(ref.value.expression.name)
    ) {
      return "slot";
    }
  }
  return undefined;
}

/**
 * The class text a `className` value can come to: its strings, the string
 * arguments of `cn(...)`, both sides of a condition, and a constant of the
 * same file it names.
 */
function classTextOf(
  node: ESTree.Node | null | undefined,
  constants: ReadonlyMap<string, ESTree.Node>,
): string {
  if (!node) {
    return "";
  }
  switch (node.type) {
    case "Literal":
      return typeof node.value === "string" ? node.value : "";
    case "TemplateLiteral":
      return node.quasis.map((quasi) => quasi.value.cooked ?? "").join(" ");
    case "JSXExpressionContainer":
      return node.expression.type === "JSXEmptyExpression"
        ? ""
        : classTextOf(node.expression, constants);
    case "ConditionalExpression":
      return `${classTextOf(node.consequent, constants)} ${classTextOf(node.alternate, constants)}`;
    case "LogicalExpression":
      return `${classTextOf(node.left, constants)} ${classTextOf(node.right, constants)}`;
    case "ArrayExpression":
      return node.elements
        .map((each) => classTextOf(each, constants))
        .join(" ");
    case "CallExpression":
      return node.callee.type === "Identifier" && node.callee.name === "cn"
        ? node.arguments.map((each) => classTextOf(each, constants)).join(" ")
        : "";
    case "Identifier": {
      const value = constants.get(node.name);
      return value ? classTextOf(value, constants) : "";
    }
    default:
      return "";
  }
}

/** Each class's utility, its variants (`hover:`, `md:`) and `!` taken off. */
const utilitiesOf = (text: string) =>
  text
    .split(/\s+/)
    .filter(Boolean)
    .map((token) =>
      token.slice(token.lastIndexOf(":") + 1).replaceAll("!", ""),
    );

/** A z utility that raises its element: `z-10`, `z-[60]`, `z-(--layer)`. */
const raises = (utility: string) => {
  const number = /^z-(?:(\d+)|\[(\d+)\])$/.exec(utility);
  if (number) {
    return Number(number[1] ?? number[2]) > 0;
  }
  return /^z-(?:\[[^\]\d][^\]]*\]|\(.+\))$/.test(utility);
};
const hangsOff = (utility: string) =>
  /^(?:top|bottom|left|right)-full$/.test(utility);

const floatOutsideTab = defineRule({
  create(context) {
    // Top-level constants a className can name.
    const constants = new Map<string, ESTree.Node>();
    // Refs that come from `useBrowserSlot`: the elements a page shows over.
    const slotRefs = new Set<string>();
    return {
      JSXAttribute(node) {
        const opening = node.parent;
        if (
          node.name.type !== "JSXIdentifier" ||
          node.name.name !== "className" ||
          opening.type !== "JSXOpeningElement" ||
          opening.name.type !== "JSXIdentifier" ||
          !isIntrinsic(opening.name.name) ||
          opening.parent.type !== "JSXElement"
        ) {
          return;
        }
        const utilities = utilitiesOf(classTextOf(node.value, constants));
        if (!utilities.some(raises)) {
          return;
        }
        const place = placeOf(opening.parent, slotRefs);
        if (place === "portal") {
          return;
        }
        if (place === "slot") {
          context.report({ messageId: "inSlot", node });
        } else if (utilities.includes("absolute") && utilities.some(hangsOff)) {
          context.report({ messageId: "hangsOff", node });
        } else if (utilities.includes("fixed")) {
          context.report({ messageId: "fixedInTree", node });
        }
      },
      Program(node) {
        for (const statement of node.body) {
          const declaration =
            statement.type === "ExportNamedDeclaration"
              ? statement.declaration
              : statement;
          if (declaration?.type !== "VariableDeclaration") {
            continue;
          }
          for (const each of declaration.declarations) {
            if (each.id.type === "Identifier" && each.init) {
              constants.set(each.id.name, each.init);
            }
          }
        }
      },
      VariableDeclarator(node) {
        if (
          node.id.type === "Identifier" &&
          node.init?.type === "CallExpression" &&
          node.init.callee.type === "Identifier" &&
          node.init.callee.name === "useBrowserSlot"
        ) {
          slotRefs.add(node.id.name);
        }
      },
    };
  },
  meta: {
    messages: {
      fixedInTree:
        "A fixed element with a z-index drawn in place stays in the stacking context around it: inside a tab, a web page covers it and takes its presses, however high the z-index. Portal it out (a Radix overlay's content, or createPortal to the portal container) or draw it over the page with OverPage; see docs/architecture/in-app-browser.md. A surface drawn once per window outside every tab takes a disable comment saying so.",
      hangsOff:
        "A list hanging off its anchor with a z-index stays in the tab's stacking context, so a web page under the anchor covers it and takes its presses. Render it as a PopoverContent anchored to the field; see docs/architecture/in-app-browser.md.",
      inSlot:
        "The page stands on the body over this slot, outside its tree, so a z-index here never lifts anything over it. Draw over a page with OverPage, or park the page while this shows (useBrowserSlot's hasLoadError); see docs/architecture/in-app-browser.md.",
    },
    schema: [],
    type: "problem",
  },
});

const noShellOpenPath = defineRule({
  create(context) {
    return {
      MemberExpression(node) {
        if (
          node.object.type === "Identifier" &&
          node.object.name === "shell" &&
          node.property.type === "Identifier" &&
          node.property.name === "openPath"
        ) {
          context.report({ messageId: "shellOpenPath", node });
        }
      },
    };
  },
  meta: {
    messages: {
      shellOpenPath:
        "shell.openPath blocks the main thread on macOS for as long as a Gatekeeper prompt is up, which hangs every window. Use openPathOnComputer from electron-main/lib/open-path.ts.",
    },
    schema: [],
    type: "problem",
  },
});

/**
 * Programs Windows ships in System32 that this repo runs. Programs that are
 * also on macOS and Linux (`tar`, `where`) are left out, since cross-platform
 * code runs those by name on purpose.
 */
const WINDOWS_SYSTEM_PROGRAM =
  /^(?:attrib|certutil|cmd|icacls|msiexec|netsh|powershell|reg|robocopy|rundll32|schtasks|takeown|taskkill|tasklist|wevtutil|wmic)(?:\.exe)?$/i;
const SPAWN_CALLS = new Set([
  "exec",
  "execFile",
  "execFileAsync",
  "execFileSync",
  "execSync",
  "spawn",
  "spawnSync",
]);

const noBareWindowsProgram = defineRule({
  create(context) {
    const check = (node: ESTree.Node | undefined) => {
      if (
        node?.type === "Literal" &&
        typeof node.value === "string" &&
        WINDOWS_SYSTEM_PROGRAM.test(node.value)
      ) {
        context.report({
          data: { name: node.value },
          messageId: "bareName",
          node,
        });
      }
    };
    return {
      CallExpression(node) {
        const callee = node.callee;
        const name =
          callee.type === "Identifier"
            ? callee.name
            : callee.type === "MemberExpression" &&
                callee.property.type === "Identifier"
              ? callee.property.name
              : undefined;
        if (name !== undefined && SPAWN_CALLS.has(name)) {
          check(node.arguments[0]);
        }
      },
      Property(node) {
        if (
          node.key.type === "Identifier" &&
          (node.key.name === "file" || node.key.name === "command")
        ) {
          check(node.value);
        }
      },
    };
  },
  meta: {
    messages: {
      bareName:
        "Windows looks for a bare “{{name}}” in the working folder and on the PATH first, so a program of that name planted there runs in its place, outside any sandbox. Run it by its System32 path: windowsSystemProgram(name), or windowsPowerShell() (lib/windows-system-program.ts).",
    },
    schema: [],
    type: "problem",
  },
});

const isImportMetaUrl = (node: ESTree.Node) =>
  node.type === "MemberExpression" &&
  node.object.type === "MetaProperty" &&
  node.property.type === "Identifier" &&
  node.property.name === "url";

const noImportMetaUrlPathname = defineRule({
  create(context) {
    return {
      BinaryExpression(node) {
        if (node.operator !== "===" && node.operator !== "!==") {
          return;
        }
        const [meta, other] = isImportMetaUrl(node.left)
          ? [node.left, node.right]
          : [node.right, node.left];
        if (
          isImportMetaUrl(meta) &&
          other.type === "TemplateLiteral" &&
          other.quasis[0]?.value.raw.startsWith("file:")
        ) {
          context.report({ messageId: "mainModule", node });
        }
      },
      MemberExpression(node) {
        if (
          node.property.type === "Identifier" &&
          node.property.name === "pathname" &&
          node.object.type === "NewExpression" &&
          node.object.callee.type === "Identifier" &&
          node.object.callee.name === "URL" &&
          node.object.arguments.some(isImportMetaUrl)
        ) {
          context.report({ messageId: "pathname", node });
        }
      },
    };
  },
  meta: {
    messages: {
      mainModule:
        "import.meta.url is percent-encoded (a space is %20), so it never equals a file:// URL built from a raw path in a checkout whose path has a space. Compare paths: path.resolve(process.argv[1]) === import.meta.filename.",
      pathname:
        "A URL's pathname is percent-encoded (a space is %20) and on Windows starts /C:/, so a script in a checkout whose path has a space can't find its own files. Use import.meta.dirname or import.meta.filename.",
    },
    schema: [],
    type: "problem",
  },
});

/**
 * Names that end in `Library` and are not the Mac's folder. Any other
 * `Library` in text can be the folder, "Photos Library" included.
 */
const LIBRARY_NAMES = ["Skill"];

/**
 * Words and keys that belong to one operating system: its file manager and
 * its places, its stores, the computer itself, and how its keys are written,
 * as symbols or as words ("Cmd+K", "hold Option"). Text that writes one
 * itself shows it on every system, so each is defined in
 * `shared/os-conventions.ts` and read from there for the system the app runs
 * on.
 */
const osWord = new RegExp(
  [
    String.raw`\b(?:Finder|Quick\s+Look|Recycle\s+Bin|(?:File|Windows)\s+Explorer|Explorer|Keychain|System\s+(?:Settings|Preferences)|macOS\s+[Ss]ettings|AppData|[Tt]his\s+(?:Mac|PC)|[Yy]our\s+(?:Mac|PC)|Cmd|[Hh]old(?:ing)?\s+(?:down\s+)?Option|Option(?=[-+]\w))\b`,
    String.raw`(?<!\b(?:${LIBRARY_NAMES.join("|")})\s+)\bLibrary\b`,
    "[⌘⌥⌃⇧↩⌫]",
  ].join("|"),
  "u",
);

/** A path names a place on disk; it is never prose, even when it reads `Library`. */
const pathLike = /^(?:~|\.{1,2})?\/|^[A-Za-z]:\\|^\\\\|^\S*\w[\\/]\w\S*$/;

const comparisons = new Set(["!=", "!==", "==", "==="]);
const logger = /^(?:console|log|\w*[Ll]ogger)$/;

/** Node types a string passes through on its way into a call. */
const passThrough = new Set([
  "BinaryExpression",
  "ConditionalExpression",
  "LogicalExpression",
  "ParenthesizedExpression",
  "TemplateLiteral",
]);

/**
 * Whether the string at `node` is code rather than text a person reads: a
 * module path, a key, a type, a value compared against, or a log line. An
 * error's message is read as text, since many reach the person.
 */
function isCode(node: ESTree.Node): boolean {
  const { parent } = node;
  switch (parent?.type) {
    case undefined: {
      return false;
    }
    case "BinaryExpression": {
      if (comparisons.has(parent.operator)) {
        return true;
      }
      break;
    }
    case "ExportAllDeclaration":
    case "ExportNamedDeclaration":
    case "ImportDeclaration":
    case "ImportExpression":
    case "SwitchCase":
    case "TSEnumMember":
    case "TSLiteralType":
    case "TSTemplateLiteralType": {
      return true;
    }
    case "MethodDefinition":
    case "Property":
    case "PropertyDefinition":
    case "TSPropertySignature": {
      if (parent.key === node && !parent.computed) {
        return true;
      }
      break;
    }
    default: {
      break;
    }
  }
  let carried: ESTree.Node = node;
  while (carried.parent && passThrough.has(carried.parent.type)) {
    carried = carried.parent;
  }
  const holder = carried.parent;
  return (
    holder?.type === "CallExpression" &&
    holder.callee.type === "MemberExpression" &&
    holder.callee.object.type === "Identifier" &&
    logger.test(holder.callee.object.name)
  );
}

const isConcatenation = (node: ESTree.Node | null | undefined) =>
  node?.type === "BinaryExpression" && node.operator === "+";

/** Whether `node` is an operand of a `+` around it, parentheses or not. */
function isConcatenated(node: ESTree.Node): boolean {
  const { parent } = node;
  return parent?.type === "ParenthesizedExpression"
    ? isConcatenated(parent)
    : isConcatenation(parent);
}

/** The operands of a `+` chain, left to right, out of their parentheses. */
function concatenated(node: ESTree.Node): ESTree.Node[] {
  if (node.type === "ParenthesizedExpression") {
    return concatenated(node.expression);
  }
  return node.type === "BinaryExpression" && node.operator === "+"
    ? [...concatenated(node.left), ...concatenated(node.right)]
    : [node];
}

/** The text a string or a template with no expressions in it always is. */
function constantText(node: ESTree.Node): string | undefined {
  if (node.type === "Literal") {
    return typeof node.value === "string" ? node.value : undefined;
  }
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? undefined;
  }
  return undefined;
}

const noOsWords = defineRule({
  create(context) {
    // A template is checked a piece of text at a time, but whether it is
    // code is a question about the whole template.
    const check = (node: ESTree.Node, text: string, whole = node) => {
      const word = osWord.exec(text)?.[0];
      if (word && !pathLike.test(text) && !isCode(whole)) {
        context.report({
          data: { word: word.replaceAll(/\s+/g, " ") },
          messageId: "osWord",
          node,
        });
      }
    };
    return {
      // Strings joined with `+` read as one ("Quick " + "Look"), so each run
      // of them is checked whole, from the outermost `+`. A run with a word
      // in one string alone was reported at that string.
      BinaryExpression(node) {
        if (!isConcatenation(node) || isConcatenated(node)) {
          return;
        }
        const runs: string[][] = [[]];
        for (const operand of concatenated(node)) {
          const text = constantText(operand);
          if (text === undefined) {
            runs.push([]);
          } else {
            runs.at(-1)?.push(text);
          }
        }
        for (const run of runs) {
          if (run.length > 1 && !run.some((text) => osWord.test(text))) {
            check(node, run.join(""));
          }
        }
      },
      JSXText(node) {
        check(node, node.value);
      },
      Literal(node) {
        if (typeof node.value === "string") {
          check(node, node.value);
        }
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw, node.parent);
      },
    };
  },
  meta: {
    messages: {
      osWord:
        "“{{word}}” belongs to one operating system, so this text says it on all of them. Read the word for the system the app runs on from shared/os-conventions.ts, adding it there if it is new. Text only ever shown on one system keeps it under `// oxlint-disable-next-line studio/no-os-words -- <where it shows>`.",
    },
    schema: [],
    type: "problem",
  },
});

/** A straight apostrophe between letters, escaped or not, as in `can\'t`. */
const straightApostrophe = /(?<=[A-Za-z}])\\?'(?=[A-Za-z])/g;

/**
 * The app's copy writes one apostrophe, the curly ’, in contractions and
 * possessives alike ("Couldn’t", "the chat’s"). Text is checked as written in
 * the source, so the fix keeps a literal's own quotes.
 */
const curlyApostrophes = defineRule({
  create(context) {
    const check = (node: ESTree.Node) => {
      const written = context.sourceCode.getText(node);
      if (written.match(straightApostrophe) === null) {
        return;
      }
      context.report({
        fix: (fixer) =>
          fixer.replaceText(node, written.replaceAll(straightApostrophe, "’")),
        messageId: "straight",
        node,
      });
    };
    return {
      JSXText: check,
      Literal(node) {
        const parent = node.parent;
        if (
          typeof node.value !== "string" ||
          parent.type === "ImportDeclaration" ||
          parent.type === "ExportNamedDeclaration" ||
          parent.type === "ExportAllDeclaration" ||
          parent.type === "ImportExpression" ||
          (parent.type === "Property" && parent.key === node)
        ) {
          return;
        }
        check(node);
      },
      TemplateElement: check,
    };
  },
  meta: {
    fixable: "code",
    messages: {
      straight:
        "Write the curly apostrophe ’ in text (Couldn’t, the chat’s), as the rest of the app does.",
    },
    schema: [],
    type: "suggestion",
  },
});

/** The modifier names a `||` chain reads, by the property it reads them through. */
const modifiersRead = (node: ESTree.Expression): string[] => {
  if (node.type === "LogicalExpression" && node.operator === "||") {
    return [...modifiersRead(node.left), ...modifiersRead(node.right)];
  }
  if (
    node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier"
  ) {
    return [node.property.name];
  }
  return [];
};

/**
 * ⌘ or Ctrl as one key is a chord macOS reads as two: Ctrl+K, Ctrl+E and
 * Ctrl+A are the text system's own line keys there, so a listener taking
 * either swallows them. A chain that reads Alt too is asking whether any
 * modifier is held, which is not a chord.
 */
const noEitherCommandKey = defineRule({
  create(context) {
    return {
      LogicalExpression(node) {
        if (
          node.operator !== "||" ||
          (node.parent.type === "LogicalExpression" &&
            node.parent.operator === "||")
        ) {
          return;
        }
        const read = modifiersRead(node);
        if (
          read.includes("metaKey") &&
          read.includes("ctrlKey") &&
          !read.includes("altKey")
        ) {
          context.report({ messageId: "eitherCommandKey", node });
        }
      },
    };
  },
  meta: {
    messages: {
      eitherCommandKey:
        "`metaKey || ctrlKey` takes Ctrl chords on macOS that belong to the text system (Ctrl+K deletes to the end of the line). Use `commandKeyHeld(event)` from client/lib/utils, or `event[conventions.commandKey]` where the OS conventions are passed in.",
    },
    schema: [],
    type: "problem",
  },
});

/**
 * What a rule finds in a file, held to the count recorded for the file in the
 * package's `.oxlintrc.json`. The places written before the rule are counted
 * there by file, and a count only falls: one over it reports every place in
 * the file, since which is new is not known here, and one under it asks for
 * the lower count.
 */
function ratchet(context: Context, rule: string) {
  const path = context.filename.replaceAll("\\", "/");
  // `as`: the rule's own schema, which `context.options` does not carry.
  const [recorded = {}] = context.options as [Record<string, number>?];
  const allowed =
    Object.entries(recorded).find(([file]) => path.endsWith(`/${file}`))?.[1] ??
    0;
  const found: {
    data?: Record<string, string>;
    messageId: string;
    node: ESTree.Node;
  }[] = [];
  return {
    add(messageId: string, node: ESTree.Node, data?: Record<string, string>) {
      found.push({ data, messageId, node });
    },
    report: (node: ESTree.Node) => {
      const disable = new RegExp(
        `oxlint-disable-next-line .*studio/${rule}(?![\\w-])`,
      );
      const excused = new Set(
        context.sourceCode
          .getAllComments()
          .filter((comment) => disable.test(comment.value))
          .map((comment) => comment.loc.end.line + 1),
      );
      // A line excused by a comment is reported for the comment to hide, and
      // takes none of the file's count.
      const counted = found.filter(
        (each) => !excused.has(each.node.loc.start.line),
      );
      const data = {
        allowed: String(allowed),
        count: String(counted.length),
      };
      for (const each of found) {
        if (counted.length > allowed || !counted.includes(each)) {
          context.report({ ...each, data: { ...each.data, ...data } });
        }
      }
      if (counted.length < allowed) {
        context.report({ data, messageId: "fewer", node });
      }
    },
  };
}

/** A count for each file that has places from before the rule. */
const RATCHET_SCHEMA = [
  { additionalProperties: { minimum: 1, type: "integer" }, type: "object" },
] as const satisfies RuleOptionsSchema;

/**
 * Sync calls that read a file's contents, by the name `node:fs` gives them,
 * the repo's wrappers over them, and `nativeImage.createFromPath`, which
 * reads the picture where it is. On a file a sync service keeps by name
 * only, each one blocks the calling thread until the file downloads.
 */
const SYNC_CONTENT_READS = new Set([
  "appendFileSync",
  "createFromPath",
  "openSync",
  "readFileSync",
  "readJsonRecordSync",
  "readSync",
  "updateJsonRecordSync",
]);
/**
 * Sync calls that list a folder, or read every file in what they copy. One the
 * service keeps by name only is downloaded to be listed, and the listing may
 * wait on macOS's approval.
 */
const SYNC_LISTINGS = new Set([
  "copyFileSync",
  "cpSync",
  "globSync",
  "opendirSync",
  "readdirSync",
]);
const FS_MODULES = new Set(["fs", "node:fs"]);

/**
 * The name a call goes by: what `node:fs` exports a function as, where it
 * was imported under another name, or else the function's or method's own.
 * `ImportDeclaration` learns those names, and is the rule's visitor too.
 */
function fsCallNames() {
  // Local names `node:fs` imports go by, to the name it exports them as.
  const fsImports = new Map<string, string>();
  return {
    ImportDeclaration: (node: ESTree.ImportDeclaration) => {
      if (!FS_MODULES.has(node.source.value)) {
        return;
      }
      for (const specifier of node.specifiers) {
        if (
          specifier.type === "ImportSpecifier" &&
          specifier.imported.type === "Identifier"
        ) {
          fsImports.set(specifier.local.name, specifier.imported.name);
        }
      }
    },
    nameOf: ({ callee }: ESTree.CallExpression): string | undefined => {
      if (callee.type === "Identifier") {
        return fsImports.get(callee.name) ?? callee.name;
      }
      return callee.type === "MemberExpression" &&
        !callee.computed &&
        callee.property.type === "Identifier"
        ? callee.property.name
        : undefined;
    },
  };
}

/**
 * Whether `openSync` is called with a flag that truncates (`"w"`, `"wx"`,
 * `"w+"`), which starts the file empty and so never waits on its contents.
 * Any other flag, or one not written as a string, is read as a read.
 */
const opensForWriting = (args: ESTree.CallExpression["arguments"]) => {
  const flags = args[1];
  return (
    flags?.type === "Literal" &&
    typeof flags.value === "string" &&
    flags.value.startsWith("w")
  );
};

/**
 * The workspace's files can live in a synced folder, and code on the main
 * thread reads them through `lib/workspace-files.ts`. A file that is only
 * ever on local disk, or a read that has to stay synchronous, is turned off
 * by file in the package's `.oxlintrc.json`, or by line, with its reason.
 * Listings and copies from before the rule covered them are a ratchet.
 */
const noSyncContentRead = defineRule({
  create(context) {
    const names = fsCallNames();
    const listings = ratchet(context, "no-sync-content-read");
    const report = (node: ESTree.CallExpression, name: string) => {
      if (SYNC_LISTINGS.has(name)) {
        listings.add("syncListing", node, { name });
        return;
      }
      if (!SYNC_CONTENT_READS.has(name)) {
        return;
      }
      if (name === "openSync" && opensForWriting(node.arguments)) {
        return;
      }
      context.report({ data: { name }, messageId: "syncContentRead", node });
    };
    return {
      CallExpression(node) {
        const name = names.nameOf(node);
        if (name !== undefined) {
          report(node, name);
        }
      },
      ImportDeclaration: names.ImportDeclaration,
      "Program:exit": listings.report,
    };
  },
  meta: {
    messages: {
      fewer:
        "This file has {{count}} synchronous listings and copies where {{allowed}} are recorded. Lower its count under studio/no-sync-content-read in the package's .oxlintrc.json, or drop the entry at none.",
      syncListing:
        "{{name}} lists a folder, or reads what it copies, on the calling thread ({{count}} here, {{allowed}} recorded), and one in a synced workspace folder may have to be downloaded or wait on macOS's approval first, which freezes the app. Use fs.promises. A folder only ever on local disk, or a call that has to stay synchronous, takes `// oxlint-disable-next-line studio/no-sync-content-read -- <why>`, or puts its file on the allowlist in the package's .oxlintrc.json.",
      syncContentRead:
        "{{name}} reads a file's contents on the calling thread, and a file in a synced workspace folder may not be downloaded yet, which freezes the app until it is. Read workspace files with lib/workspace-files.ts (packages/workspace). A file only ever on local disk, or a read that has to stay synchronous, goes on the allowlist in the package's .oxlintrc.json, or takes `// oxlint-disable-next-line studio/no-sync-content-read -- <why>`.",
    },
    schema: RATCHET_SCHEMA,
    type: "problem",
  },
});

/**
 * Sync calls that write a file, by the name `node:fs` gives them, and the
 * repo's wrappers over them. An append or a copy is a read too, and
 * `no-sync-content-read` reports it as one.
 */
const SYNC_WRITES = new Set([
  "appendFileSync",
  "copyFileSync",
  "rewriteFileSync",
  "writeDeviceStatusFileSync",
  "writeFileSync",
  "writeJsonAtomic",
  "writeStoreRowsSync",
  "writeSync",
]);

/**
 * A sync write in the main process holds every window until the disk is
 * done, however often it comes: a file rewritten on each tab switch did.
 * The writes that have to stay synchronous are counted by file in the
 * package's `.oxlintrc.json`, each with its reason, or excused by line.
 */
const noSyncWrite = defineRule({
  create(context) {
    const names = fsCallNames();
    const writes = ratchet(context, "no-sync-write");
    return {
      CallExpression(node) {
        const name = names.nameOf(node);
        if (name !== undefined && SYNC_WRITES.has(name)) {
          writes.add("syncWrite", node, { name });
        }
      },
      ImportDeclaration: names.ImportDeclaration,
      "Program:exit": writes.report,
    };
  },
  meta: {
    messages: {
      fewer:
        "This file has {{count}} synchronous writes where {{allowed}} are recorded. Lower its count under studio/no-sync-write in apps/studio/.oxlintrc.json, or drop the entry at none.",
      syncWrite:
        "{{name}} writes on the main process's thread, and every window waits until the disk is done ({{count}} here, {{allowed}} recorded). Use fs.promises, written to a temporary file and renamed into place. A write that has to finish before the process goes on (a launch step, the quit's last flush) gets its file's count raised in apps/studio/.oxlintrc.json with its reason, or takes `// oxlint-disable-next-line studio/no-sync-write -- <why>`.",
    },
    schema: RATCHET_SCHEMA,
    type: "problem",
  },
});

/** Sync calls that ask the disk about a file, by the name `node:fs` gives them, and the app's wrappers over them. */
const SYNC_FILE_CHECKS = new Set([
  "existsSync",
  "isDataless",
  "lstatSync",
  "presenceOfSync",
  "realpathSync",
  "statSync",
]);

/**
 * The browser and the channel a window reads a person's files through are
 * asked about files anywhere, and a check of one on a network share whose
 * server is gone holds the calling thread for good. Checks from before the
 * rule are counted by file in the package's `.oxlintrc.json`.
 */
const noSyncFileCheck = defineRule({
  create(context) {
    const names = fsCallNames();
    const checks = ratchet(context, "no-sync-file-check");
    return {
      CallExpression(node) {
        const name = names.nameOf(node);
        if (name !== undefined && SYNC_FILE_CHECKS.has(name)) {
          checks.add("syncCheck", node, { name });
        }
      },
      ImportDeclaration: names.ImportDeclaration,
      "Program:exit": checks.report,
    };
  },
  meta: {
    messages: {
      fewer:
        "This file has {{count}} synchronous file checks where {{allowed}} are recorded. Lower its count under studio/no-sync-file-check in the package's .oxlintrc.json, or drop the entry at none.",
      syncCheck:
        "{{name}} asks the disk about a file on the main process's thread ({{count}} here, {{allowed}} recorded), and one that stopped answering, such as a network share whose server is gone, freezes every window. Use fs.promises, isDatalessAsync or presenceOf, and where something waits on the answer, wait only a moment (browser-view/download-files.ts). A file only ever on local disk, or a check that has to stay synchronous, takes `// oxlint-disable-next-line studio/no-sync-file-check -- <why>`.",
    },
    schema: RATCHET_SCHEMA,
    type: "problem",
  },
});

/**
 * Whether an `rmSync` call's options may delete a folder's contents:
 * `recursive` set to anything but `false`, or options not written out
 * where the call is (a variable, a spread, a computed key).
 */
const removesRecursively = (args: ESTree.CallExpression["arguments"]) => {
  const options = args[1];
  if (options === undefined) {
    return false;
  }
  if (options.type !== "ObjectExpression") {
    return true;
  }
  let recursive = false;
  for (const property of options.properties) {
    if (property.type === "SpreadElement" || property.computed) {
      recursive = true;
      continue;
    }
    const key =
      property.key.type === "Identifier"
        ? property.key.name
        : property.key.type === "Literal"
          ? property.key.value
          : undefined;
    if (key === "recursive") {
      recursive = !(
        property.value.type === "Literal" && property.value.value === false
      );
    }
  }
  return recursive;
};

/**
 * Node 24's native `fs.cpSync` and recursive `fs.rmSync` walk folders with
 * std::filesystem, which takes a Windows junction for a folder. The copy
 * walks into one and ends the process at a dangling junction or a folder it
 * can't read; the delete empties a live junction's target and at a dangling
 * one deletes nothing. `lib/move-entry.ts` (packages/workspace) walks the
 * tree itself, and is the one place these calls are made.
 */
const noJunctionFollowingFs = defineRule({
  create(context) {
    const names = fsCallNames();
    return {
      CallExpression(node) {
        const name = names.nameOf(node);
        if (name === "cpSync") {
          context.report({ messageId: "copy", node });
        } else if (name === "rmSync" && removesRecursively(node.arguments)) {
          context.report({ messageId: "remove", node });
        }
      },
      ImportDeclaration: names.ImportDeclaration,
    };
  },
  meta: {
    messages: {
      copy: "fs.cpSync's native copy takes a Windows junction for a folder and walks into it, and at a dangling junction or a folder it can't read it ends the whole process with no error to catch. Copy with copyEntrySync from @instrument-org/workspace/launch (./move-entry in packages/workspace), which copies a link as a link and throws an Error. Where that can't be imported, take `// oxlint-disable-next-line studio/no-junction-following-fs -- <why>`.",
      remove:
        "A recursive fs.rmSync takes a Windows junction for a folder: it deletes everything a live one points to, and at a dangling one deletes nothing and reports success. Delete with removeEntrySync from @instrument-org/workspace/launch (./move-entry in packages/workspace), which unlinks every link under the folder first. Options not written out at the call count as recursive. Where that can't be imported, take `// oxlint-disable-next-line studio/no-junction-following-fs -- <why>`.",
    },
    schema: [],
    type: "problem",
  },
});

/**
 * Calls that read a file's contents: `node:fs`'s and the repo's wrappers
 * (`readText`, `readJsonRecord`).
 */
const CONTENT_READ = /^(?:readFile(?:Sync)?|read(?:Text|Json)\w*)$/;

/** Calls that list a folder. */
const FOLDER_LISTING = /^(?:opendir|readdir)(?:Sync)?$/;

const isDiskRead = (name: string) =>
  CONTENT_READ.test(name) || FOLDER_LISTING.test(name);

const isFunctionNode = (node: ESTree.Node): node is FunctionNode =>
  node.type === "ArrowFunctionExpression" ||
  node.type === "FunctionDeclaration" ||
  node.type === "FunctionExpression";

/**
 * A read whose every error is answered as "no file yet": a `catch` that never
 * looks at its error, or a `.catch` callback on the read that never does. A
 * file that is there and failed to read (busy, denied, a cloud copy still
 * downloading) then reads as missing, and a write after it puts a default
 * over what was there. A folder's listing answered so reads as an empty
 * folder, and what was in it as deleted. The places from before the rule, and
 * from before it covered listings, are a ratchet.
 */
const noReadErrorAsMissing = defineRule({
  create(context) {
    const names = fsCallNames();
    const found = ratchet(context, "no-read-error-as-missing");
    // Catches and `.catch` callbacks to judge, with the read each covers and
    // whether it names its error or throws.
    const handlers = new Map<
      ESTree.Node,
      { param: ESTree.Node | undefined; read: string; seen: boolean }
    >();
    // A destructured error (`catch ({ code })`) is one the handler reads.
    const isPattern = (param: ESTree.Node | undefined) =>
      param !== undefined && param.type !== "Identifier";
    const handlerParam = (node: ESTree.Node): ESTree.Node | undefined => {
      const param =
        node.type === "CatchClause"
          ? node.param
          : isFunctionNode(node)
            ? node.params[0]
            : undefined;
      return param ?? undefined;
    };
    return {
      CallExpression(node) {
        const name = names.nameOf(node);
        if (name !== undefined && isDiskRead(name)) {
          // The try whose block the read is in, inside the same function.
          let child: ESTree.Node = node;
          for (let at: ESTree.Node | null = node.parent; at; at = at.parent) {
            if (isFunctionNode(at)) {
              break;
            }
            if (
              at.type === "TryStatement" &&
              at.block === child &&
              at.handler
            ) {
              const existing = handlers.get(at.handler);
              handlers.set(at.handler, {
                param: handlerParam(at.handler),
                read: name,
                seen: existing?.seen ?? isPattern(handlerParam(at.handler)),
              });
              break;
            }
            child = at;
          }
        }
        const callee = node.callee;
        const callback = node.arguments[0];
        if (
          callee.type === "MemberExpression" &&
          callee.property.type === "Identifier" &&
          callee.property.name === "catch" &&
          callee.object.type === "CallExpression" &&
          callback !== undefined &&
          isFunctionNode(callback)
        ) {
          const read = names.nameOf(callee.object);
          if (read !== undefined && isDiskRead(read)) {
            handlers.set(callback, {
              param: handlerParam(callback),
              read,
              seen: isPattern(handlerParam(callback)),
            });
          }
        }
      },
      Identifier(node) {
        for (let at: ESTree.Node | null = node.parent; at; at = at.parent) {
          const handler = handlers.get(at);
          if (
            handler?.param?.type === "Identifier" &&
            handler.param !== node &&
            handler.param.name === node.name
          ) {
            handler.seen = true;
            return;
          }
        }
      },
      ImportDeclaration: names.ImportDeclaration,
      "Program:exit"(node) {
        for (const [handler, { read, seen }] of handlers) {
          if (!seen) {
            found.add(
              FOLDER_LISTING.test(read) ? "asEmpty" : "asMissing",
              handler,
              { name: read },
            );
          }
        }
        found.report(node);
      },
      ThrowStatement(node) {
        for (let at: ESTree.Node | null = node.parent; at; at = at.parent) {
          const handler = handlers.get(at);
          if (handler) {
            handler.seen = true;
            return;
          }
          if (isFunctionNode(at)) {
            return;
          }
        }
      },
    };
  },
  meta: {
    messages: {
      asEmpty:
        "Every error of this {{name}} is answered as if the folder were empty ({{count}} here, {{allowed}} recorded). A folder that is there and failed to list (denied, a cloud service that doesn't answer) then reads as having nothing in it, and what it has as deleted. Answer empty only for ENOENT and rethrow the rest. Where what isn't found is then taken for deleted, ENOENT counts only with the workspace there (`isWorkspaceThere`): a disk unplugged gives the same error. A best-effort listing nothing is decided by (a cache, a cleanup) takes `// oxlint-disable-next-line studio/no-read-error-as-missing -- <why>`.",
      asMissing:
        "Every error of this {{name}} is answered as if the file were missing ({{count}} here, {{allowed}} recorded). A file that is there and failed to read (busy, denied, a cloud copy still downloading) then reads as empty, and a write after it puts the default over what was there. Answer the default only for ENOENT and rethrow the rest. A best-effort read nothing writes back (a cache, a preview) takes `// oxlint-disable-next-line studio/no-read-error-as-missing -- <why>`.",
      fewer:
        "This file has {{count}} reads and listings answered as missing on any error where {{allowed}} are recorded. Lower its count under studio/no-read-error-as-missing in the package's .oxlintrc.json, or drop the entry at none.",
    },
    schema: RATCHET_SCHEMA,
    type: "problem",
  },
});

/**
 * The readers `workspace-files.ts` gives that wait as long as the file takes:
 * on a file a cloud service keeps by name only, or one a stuck sync engine
 * never brings down, that can be hours. `CachedReads` is one of them unless
 * made with a time limit (`withinMs`).
 */
const UNBOUNDED_WORKSPACE_READS = new Set([
  "CachedReads",
  "readBytes",
  "readHead",
  "readLinesFrom",
  "readText",
]);

/**
 * A read of a file under the workspace that waits for as long as the file
 * takes, where the person or the agent may be waiting on it. Told by where
 * the reader comes from (`workspace-files.ts`), so a reader of that name
 * from anywhere else is left alone. The reads from before the rule are a
 * ratchet.
 */
const noUnboundedWorkspaceRead = defineRule({
  create(context) {
    const found = ratchet(context, "no-unbounded-workspace-read");
    // Local names of the unbounded readers, to the name the module gives them.
    const readers = new Map<string, string>();
    const isHome = /(?:^|\/)workspace-files\.ts$/.test(
      context.filename.replaceAll("\\", "/"),
    );
    const check = (node: ESTree.Node, callee: ESTree.Node) => {
      const name =
        callee.type === "Identifier" ? readers.get(callee.name) : undefined;
      if (name !== undefined && !isHome) {
        found.add("unbounded", node, { name });
      }
    };
    return {
      CallExpression(node) {
        check(node, node.callee);
      },
      ImportDeclaration(node) {
        if (!/(?:^|\/)workspace-files(?:\.ts)?$/.test(node.source.value)) {
          return;
        }
        for (const specifier of node.specifiers) {
          if (
            specifier.type === "ImportSpecifier" &&
            specifier.imported.type === "Identifier" &&
            UNBOUNDED_WORKSPACE_READS.has(specifier.imported.name)
          ) {
            readers.set(specifier.local.name, specifier.imported.name);
          }
        }
      },
      NewExpression(node) {
        // `CachedReads` given its options reads with a time limit (`withinMs`).
        if (node.arguments.length < 2) {
          check(node, node.callee);
        }
      },
      "Program:exit": found.report,
    };
  },
  meta: {
    messages: {
      fewer:
        "This file has {{count}} workspace reads with no time limit where {{allowed}} are recorded. Lower its count under studio/no-unbounded-workspace-read in the package's .oxlintrc.json, or drop the entry at none.",
      unbounded:
        "{{name}} waits for as long as the file takes ({{count}} here, {{allowed}} recorded), and a file a cloud service keeps by name only, or one a stuck sync engine never brings down, can take hours, holding whatever waits on it. Read with readPromptly or readTextPromptly (workspace-files.ts), which answer FileNotAtHand for a file still in the cloud, and show or say that it is. A reader nothing waits on (a migration, the records copier, a background sweep) takes `// oxlint-disable-next-line studio/no-unbounded-workspace-read -- <why>`.",
    },
    schema: RATCHET_SCHEMA,
    type: "problem",
  },
});

/**
 * Words a screen says of a file, folder or chat that isn't there: `Missing`
 * (`FILE_MISSING_LABEL`), “Can’t find “…”” and “Couldn’t find “…”” of a
 * name, “no longer exists”, “is missing”.
 */
const ABSENCE_WORDS =
  /^Missing$|\b(?:Can|Couldn)[’']t find “|\bno longer exists\b|\bis missing\b/;

/**
 * A screen that calls a file, folder or chat missing on its own: in a folder a
 * cloud service syncs, what isn't here may only not have arrived yet, and
 * only the shared presence (`use-file-presence.ts`, `window/not-found.tsx`)
 * tells the two apart. Told by the words, since a verdict is what the person
 * reads, and by `FILE_MISSING_LABEL` used outside its home. The places from
 * before the rule are a ratchet.
 */
const missingFromPresence = defineRule({
  create(context) {
    const found = ratchet(context, "missing-from-presence");
    const check = (node: ESTree.Node, text: string) => {
      if (ABSENCE_WORDS.test(text.trim())) {
        found.add("ownVerdict", node);
      }
    };
    return {
      Identifier(node) {
        if (
          node.name === "FILE_MISSING_LABEL" &&
          node.parent.type !== "ImportSpecifier"
        ) {
          found.add("ownVerdict", node);
        }
      },
      JSXText(node) {
        check(node, node.value.replaceAll(/\s+/g, " "));
      },
      Literal(node) {
        if (typeof node.value === "string") {
          check(node, node.value);
        }
      },
      "Program:exit": found.report,
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw);
      },
    };
  },
  meta: {
    messages: {
      fewer:
        "This file has {{count}} missing verdicts of its own where {{allowed}} are recorded. Lower its count under studio/missing-from-presence in apps/studio/.oxlintrc.json, or drop the entry at none.",
      ownVerdict:
        "This calls something missing on its own ({{count}} here, {{allowed}} recorded). In a folder a cloud service syncs, a file, folder or chat that isn't here may not have arrived yet, and calling it gone is wrong for hours. Take the words from the shared presence: fileAbsenceLabel (hooks/use-file-presence.ts) for a card, the components in window/not-found.tsx for a screen. Words about something no cloud service brings (a device, a setting) take `// oxlint-disable-next-line studio/missing-from-presence -- <why>`.",
    },
    schema: RATCHET_SCHEMA,
    type: "problem",
  },
});

type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

const optsOutOfMemo = (fn: FunctionNode) =>
  fn.body?.type === "BlockStatement" &&
  fn.body.body.some(
    (statement) =>
      statement.type === "ExpressionStatement" &&
      statement.directive === "use no memo",
  );

/**
 * The transcript's stage keeps a clock and the reveals outside React, and a
 * hook reading either while rendering gets a stale answer from a memoized
 * render: a cached `stage.now()` once dated a fold long over and slid a reply
 * up. So a function taking the stage opts out of React Compiler memoizing.
 */
const stageReaderOptsOut = defineRule({
  create(context) {
    // The functions the visit is inside, innermost last.
    const functions: FunctionNode[] = [];
    const enter = (node: FunctionNode) => {
      functions.push(node);
    };
    const exit = () => {
      functions.pop();
    };
    return {
      ArrowFunctionExpression: enter,
      "ArrowFunctionExpression:exit": exit,
      CallExpression(node) {
        if (
          node.callee.type !== "Identifier" ||
          node.callee.name !== "useStage"
        ) {
          return;
        }
        const fn = functions.at(-1);
        if (fn && !optsOutOfMemo(fn)) {
          context.report({ messageId: "stageReader", node });
        }
      },
      FunctionDeclaration: enter,
      "FunctionDeclaration:exit": exit,
      FunctionExpression: enter,
      "FunctionExpression:exit": exit,
    };
  },
  meta: {
    messages: {
      stageReader:
        'A function taking the stage reads its clock or reveals outside React, which a memoized render answers from an earlier time. Open the function with the "use no memo" directive and a line saying what it reads.',
    },
    schema: [],
    type: "problem",
  },
});

const TIMERS = new Set(["requestAnimationFrame", "setInterval", "setTimeout"]);

/** The timer a call starts, by name, as a global's or as a window's own. */
const timerStarted = ({ callee }: ESTree.CallExpression) => {
  const name =
    callee.type === "Identifier"
      ? callee.name
      : callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.property.type === "Identifier"
        ? callee.property.name
        : undefined;
  return name !== undefined && TIMERS.has(name) ? name : undefined;
};

/** Whether what a call answers goes nowhere, so nothing can cancel the timer. */
const isDiscarded = (node: ESTree.CallExpression) => {
  const { parent } = node;
  if (parent.type === "ExpressionStatement") {
    return true;
  }
  if (parent.type === "UnaryExpression") {
    return parent.operator === "void";
  }
  if (parent.type !== "ArrowFunctionExpression" || parent.body !== node) {
    return false;
  }
  // An arrow answering its timer hands the handle on, but for one given to a
  // promise or to another timer, which read nothing from it.
  const caller = parent.parent;
  return caller.type === "NewExpression"
    ? caller.callee.type === "Identifier" && caller.callee.name === "Promise"
    : caller.type === "CallExpression" &&
        caller.callee !== parent &&
        timerStarted(caller) !== undefined;
};

const isZeroDelay = (node: ESTree.CallExpression, timer: string) => {
  const delay = node.arguments[1];
  return (
    timer === "setTimeout" &&
    (delay === undefined || (delay.type === "Literal" && delay.value === 0))
  );
};

/**
 * A timer whose handle nothing keeps cannot be canceled, so it acts on
 * whatever is there when it goes off, and one of no delay waits only for
 * whatever happens to be queued. The places from before the rule are a ratchet.
 */
const noLooseTimers = defineRule({
  create(context) {
    const sites = ratchet(context, "no-loose-timers");
    return {
      CallExpression(node) {
        const timer = timerStarted(node);
        if (timer === undefined) {
          return;
        }
        if (isZeroDelay(node, timer)) {
          sites.add("zeroDelay", node);
        } else if (isDiscarded(node)) {
          sites.add(timer, node);
        }
      },
      "Program:exit": sites.report,
    };
  },
  meta: {
    messages: {
      fewer:
        "This file has {{count}} loose timers where {{allowed}} are recorded. Lower its count under studio/no-loose-timers in apps/studio/.oxlintrc.json, or drop the entry at none.",
      requestAnimationFrame:
        "Nothing can cancel this frame ({{count}} loose timers here, {{allowed}} recorded). What a render draws is read or focused in useLayoutEffect or the element's ref; a wait for a paint is afterNextPaint; otherwise keep the handle and cancel it. A wait with no event and nothing to cancel takes `// oxlint-disable-next-line studio/no-loose-timers -- <why>`.",
      setInterval:
        "Nothing can stop this interval ({{count}} loose timers here, {{allowed}} recorded). A clock on screen is useNow; re-reading something is a live query or refetchInterval; otherwise keep the handle and clear it.",
      setTimeout:
        "Nothing can cancel this timer, so it goes off over whatever came since ({{count}} loose timers here, {{allowed}} recorded). Wait for the thing itself: onCloseAutoFocus, transitionend, the promise. A real delay keeps its handle and clears it as it starts again and as its owner goes. A wait with no event and nothing to cancel takes `// oxlint-disable-next-line studio/no-loose-timers -- <why>`.",
      zeroDelay:
        "A timer of no delay runs after whatever happens to be queued ({{count}} loose timers here, {{allowed}} recorded). Put the work in the layout effect that follows the state change, in the handler that causes it, or in a menu's onCloseAutoFocus. Work that must leave the event it is in takes `// oxlint-disable-next-line studio/no-loose-timers -- <why>`.",
    },
    schema: RATCHET_SCHEMA,
    type: "problem",
  },
});

/** The names the two ends of a chain go by: `rpcClient` in `rpcClient.a.b.call`. */
const chainOf = (node: ESTree.Node): string[] => {
  switch (node.type) {
    case "ChainExpression":
    case "ParenthesizedExpression":
    case "TSNonNullExpression": {
      return chainOf(node.expression);
    }
    case "Identifier": {
      return [node.name];
    }
    case "MemberExpression": {
      const name =
        !node.computed && node.property.type === "Identifier"
          ? node.property.name
          : "";
      return [...chainOf(node.object), name];
    }
    default: {
      return [];
    }
  }
};

/** The window's clients: the one for everything, and the one for main alone. */
const RPC_CLIENTS = ["mainClient", "rpcClient"];

const isRpcCall = (node: ESTree.CallExpression) => {
  const chain = chainOf(node.callee);
  return RPC_CLIENTS.includes(chain[0] ?? "") && chain.at(-1) === "call";
};

const isFunction = (
  node: ESTree.Node | null | undefined,
): node is FunctionNode =>
  node?.type === "ArrowFunctionExpression" ||
  node?.type === "FunctionDeclaration" ||
  node?.type === "FunctionExpression";

type Fate = "handled" | "silenced" | "unheard";

/**
 * What a `.catch` handler makes of a failure. One that does nothing silences
 * it, unless a comment in it says why nothing is what should happen.
 */
const handlerFate = (
  handler: ESTree.Node | undefined,
  hasComment: (node: ESTree.Node) => boolean,
): Fate => {
  if (!handler) {
    return "unheard";
  }
  if (handler.type === "Identifier") {
    return handler.name === "undefined"
      ? "unheard"
      : handler.name === "noop"
        ? "silenced"
        : "handled";
  }
  if (handler.type === "Literal") {
    return "unheard";
  }
  if (!isFunction(handler)) {
    return "handled";
  }
  const body: ESTree.Node | null = handler.body;
  const empty =
    body?.type === "BlockStatement"
      ? body.body.length === 0
      : body?.type === "Identifier"
        ? body.name === "undefined"
        : (body?.type === "UnaryExpression" && body.operator === "void") ||
          (body?.type === "Literal" && body.value === null);
  return empty && !hasComment(handler) ? "silenced" : "handled";
};

/**
 * Handlers of events, which read nothing from what they are answered, by the
 * names this client's elements give them. A component's own `onSave` may wait
 * for the promise it is answered, so only these count.
 */
const EVENT_HANDLER =
  /^on(?:Blur|Change|CheckedChange|Click|ContextMenu|Copy|DoubleClick|Drag\w*|Drop|Focus|Input|Key(?:Down|Up)|Mouse\w+|OpenChange|Paste|Pointer\w+|Select|Submit|ValueChange)$/;

/** Whether a function is an event's, as an attribute or in an object of them. */
const isEventHandler = (fn: ESTree.Node): boolean => {
  const { parent } = fn;
  const name =
    parent?.type === "JSXExpressionContainer" &&
    parent.parent.type === "JSXAttribute"
      ? parent.parent.name
      : parent?.type === "Property"
        ? parent.key
        : undefined;
  return (
    (name?.type === "JSXIdentifier" || name?.type === "Identifier") &&
    EVENT_HANDLER.test(name.name)
  );
};

/** What becomes of a failure thrown at `node`, inside its function. */
const thrownFate = (
  node: ESTree.Node,
  hasComment: (node: ESTree.Node) => boolean,
): Fate => {
  let inner: ESTree.Node = node;
  for (let outer = node.parent; outer; outer = outer.parent) {
    if (
      outer.type === "TryStatement" &&
      outer.block === inner &&
      outer.handler
    ) {
      return outer.handler.body.body.length === 0 && !hasComment(outer.handler)
        ? "silenced"
        : "handled";
    }
    if (isFunction(outer)) {
      if (isEventHandler(outer)) {
        return "unheard";
      }
      const called = outer.parent;
      const isCalled =
        called.type === "ParenthesizedExpression" ? called.parent : called;
      return isCalled.type === "CallExpression" &&
        isCalled.callee === (called === isCalled ? outer : called)
        ? promiseFate(isCalled, hasComment)
        : "handled";
    }
    inner = outer;
  }
  return "handled";
};

/** What becomes of a failure in the promise `node` answers. */
const promiseFate = (
  node: ESTree.Node,
  hasComment: (node: ESTree.Node) => boolean,
): Fate => {
  const { parent } = node;
  switch (parent?.type) {
    case "ArrayExpression": {
      const call = parent.parent;
      return call.type === "CallExpression" &&
        ["all", "any", "race"].includes(chainOf(call.callee).at(-1) ?? "") &&
        chainOf(call.callee)[0] === "Promise"
        ? promiseFate(call, hasComment)
        : "handled";
    }
    case "ArrowFunctionExpression": {
      if (parent.body !== node) {
        return "handled";
      }
      if (isEventHandler(parent)) {
        return "unheard";
      }
      return "handled";
    }
    case "AwaitExpression": {
      return thrownFate(parent, hasComment);
    }
    case "ChainExpression":
    case "ConditionalExpression":
    case "LogicalExpression":
    case "ParenthesizedExpression":
    case "TSAsExpression":
    case "TSNonNullExpression":
    case "TSSatisfiesExpression": {
      return promiseFate(parent, hasComment);
    }
    case "ExpressionStatement": {
      return "unheard";
    }
    case "MemberExpression": {
      const call = parent.parent;
      if (
        parent.object !== node ||
        call.type !== "CallExpression" ||
        call.callee !== parent ||
        parent.computed ||
        parent.property.type !== "Identifier"
      ) {
        return "handled";
      }
      const handler =
        parent.property.name === "catch"
          ? call.arguments[0]
          : parent.property.name === "then"
            ? call.arguments[1]
            : undefined;
      const fate = handlerFate(handler, hasComment);
      return fate === "unheard" ? promiseFate(call, hasComment) : fate;
    }
    case "ReturnStatement": {
      let fn: ESTree.Node | null = parent.parent;
      while (fn && !isFunction(fn)) {
        fn = fn.parent;
      }
      return fn && isEventHandler(fn) ? "unheard" : "handled";
    }
    case "UnaryExpression": {
      return parent.operator === "void" ? "unheard" : "handled";
    }
    default: {
      return "handled";
    }
  }
};

/**
 * A call to the main process whose failure goes nowhere: the person did
 * something, nothing happened, and nothing said so. It follows the promise
 * through `then` and `finally`, `&&` and `?:`, `Promise.all`, an awaited line
 * with no `catch` around it in an event handler or a function run on the spot,
 * and a `catch` that does nothing. A promise handed on is its receiver's.
 */
const noSilentRpc = defineRule({
  create(context) {
    const sites = ratchet(context, "no-silent-rpc");
    const comments = context.sourceCode.getAllComments();
    const hasComment = (node: ESTree.Node) =>
      comments.some(
        (comment) =>
          comment.range[0] >= node.range[0] &&
          comment.range[1] <= node.range[1],
      );
    return {
      CallExpression(node) {
        if (!isRpcCall(node)) {
          return;
        }
        const fate = promiseFate(node, hasComment);
        if (fate !== "handled") {
          sites.add(fate, node);
        }
      },
      "Program:exit": sites.report,
    };
  },
  meta: {
    messages: {
      fewer:
        "This file has {{count}} main-process calls whose failure goes nowhere, where {{allowed}} are recorded. Lower its count under studio/no-silent-rpc in apps/studio/.oxlintrc.json, or drop the entry at none.",
      silenced:
        "This call's failure is caught and dropped ({{count}} silent calls here, {{allowed}} recorded). Say so to the person (`toast.error(\"Couldn't …\", { cause: error })`), or write in the catch why nothing should happen.",
      unheard:
        'Nothing hears this call fail, so the person sees nothing happen ({{count}} silent calls here, {{allowed}} recorded). For something they did, `.catch((error: unknown) => toast.error("Couldn\'t …", { cause: error }))`. For work they did not ask for, a catch with a comment saying why nothing should happen.',
    },
    schema: RATCHET_SCHEMA,
    type: "problem",
  },
});

/** TanStack Query's hooks, each answering a new result object on every render. */
const QUERY_HOOKS = new Set([
  "useInfiniteQuery",
  "useMutation",
  "useQueries",
  "useQuery",
  "useSuspenseInfiniteQuery",
  "useSuspenseQueries",
  "useSuspenseQuery",
]);

/** Node types that carry a value on whole: the value itself, or one holding it. */
const CARRIES_WHOLE = new Set([
  "ArrayExpression",
  "ConditionalExpression",
  "JSXExpressionContainer",
  "LogicalExpression",
  "ObjectExpression",
  "ParenthesizedExpression",
  "Property",
  "SpreadElement",
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
]);

/**
 * Whether a call names a `combine`, whose answer TanStack Query keeps from one
 * render to the next until the results it reads change.
 */
const combines = (node: ESTree.CallExpression) => {
  const [options] = node.arguments;
  return (
    options?.type === "ObjectExpression" &&
    options.properties.some(
      (property) =>
        property.type === "Property" &&
        property.key.type === "Identifier" &&
        property.key.name === "combine",
    )
  );
};

/**
 * React's hooks that compare what they are handed by identity: a dependency
 * list, or a value kept until it changes. A hook of the app's own reads the
 * fields it needs, which the React Compiler keeps it by.
 */
const IDENTITY_HOOKS = new Set([
  "useCallback",
  "useEffect",
  "useImperativeHandle",
  "useInsertionEffect",
  "useLayoutEffect",
  "useMemo",
]);

/**
 * Where a value at `node` is handed whole, past what carries it on: a
 * prop, an identity hook's argument (its dependencies included), or a name of
 * its own to follow. A field read off it, or a test of it, hands nothing on.
 */
function handedWhole(node: ESTree.Node): "alias" | "hook" | "prop" | undefined {
  let value = node;
  let { parent } = value;
  while (
    parent &&
    CARRIES_WHOLE.has(parent.type) &&
    !(parent.type === "ConditionalExpression" && parent.test === value) &&
    !(parent.type === "Property" && parent.value !== value)
  ) {
    value = parent;
    ({ parent } = value);
  }
  switch (parent?.type) {
    case "JSXAttribute":
    case "JSXSpreadAttribute": {
      return "prop";
    }
    case "CallExpression": {
      const { callee } = parent;
      return callee !== value &&
        callee.type === "Identifier" &&
        IDENTITY_HOOKS.has(callee.name)
        ? "hook"
        : undefined;
    }
    case "VariableDeclarator": {
      return parent.init === value && parent.id.type === "Identifier"
        ? "alias"
        : undefined;
    }
    default: {
      return undefined;
    }
  }
}

/**
 * A query's result object is new on every render, so a prop or a dependency
 * holding it whole changes every render too, and nothing reading it keeps
 * what it derived: a child memoized on it draws again, an effect depending on
 * it runs again. Its fields (`.data`, `.mutate`) hold still until they
 * change, and so does what a `combine` answers. The name the result is given
 * is followed, and a name that is given in turn; a hook of the app's own that
 * returns a result whole is not followed into its callers.
 */
const noWholeQueryResult = defineRule({
  create(context) {
    const check = (node: ESTree.Node, hook: string, followed: boolean) => {
      const handed = handedWhole(node);
      if (handed === "prop" || handed === "hook") {
        context.report({ data: { hook }, messageId: "wholeQueryResult", node });
        return;
      }
      if (handed !== "alias" || followed) {
        return;
      }
      let declarator: ESTree.Node | null = node.parent;
      while (declarator && declarator.type !== "VariableDeclarator") {
        declarator = declarator.parent;
      }
      if (declarator?.type !== "VariableDeclarator") {
        return;
      }
      for (const variable of context.sourceCode.getDeclaredVariables(
        declarator,
      )) {
        for (const reference of variable.references) {
          if (!reference.init) {
            check(reference.identifier, hook, node.type !== "CallExpression");
          }
        }
      }
    };
    return {
      CallExpression(node) {
        if (
          node.callee.type === "Identifier" &&
          QUERY_HOOKS.has(node.callee.name) &&
          !combines(node)
        ) {
          check(node, node.callee.name, false);
        }
      },
    };
  },
  meta: {
    messages: {
      wholeQueryResult:
        "{{hook}}'s result is a new object on every render, so a prop or a dependency holding it whole changes every render, and nothing downstream keeps what it derives. Hand over the field it reads: `.data`, `.mutate`, `.isPending`.",
    },
    schema: [],
    type: "problem",
  },
});

/**
 * Two doc comments with no line between them: code that moved or was replaced
 * leaves its comment behind, on top of the comment of whatever took its
 * place. A doc comment set off by a blank line is a file's or a section's,
 * and passes.
 */
const noStackedDocComments = defineRule({
  create(context) {
    return {
      Program() {
        const { sourceCode } = context;
        const comments = sourceCode.getAllComments();
        for (const [index, comment] of comments.entries()) {
          const next = comments[index + 1];
          if (
            next &&
            comment.type === "Block" &&
            next.type === "Block" &&
            comment.value.startsWith("*") &&
            next.value.startsWith("*") &&
            /^[ \t]*\r?\n[ \t]*$/u.test(
              sourceCode.text.slice(comment.range[1], next.range[0]),
            )
          ) {
            context.report({ messageId: "stacked", node: comment });
          }
        }
      },
    };
  },
  meta: {
    messages: {
      stacked:
        "Two doc comments in a row: the first describes code that moved or was replaced. Keep the one that describes the code below, fold anything still true into it, and delete the other.",
    },
    schema: [],
    type: "problem",
  },
});

// A class list that scrolls, and whether it has chosen how its edges end. The
// choice is read from the whole class list: the `className` it is in, or the
// `cn(...)` call, or the string alone.
const scrollingClass = /(?:^|\s)!?overflow-(?:[xy]-)?(?:auto|scroll)!?(?:\s|$)/;
const scrollFadeChoice = /(?:^|[\s"'`])scroll-fade-(?:x|y|b|none)(?:[\s"'`]|$)/;

function classListOf(node: ESTree.Node): ESTree.Node {
  let list: ESTree.Node = node;
  for (let at = node.parent; at; at = at.parent) {
    if (at.type === "JSXAttribute") {
      return at;
    }
    if (
      at.type === "CallExpression" &&
      at.callee.type === "Identifier" &&
      at.callee.name === "cn"
    ) {
      list = at;
      continue;
    }
    if (
      at.type === "ConditionalExpression" ||
      at.type === "LogicalExpression" ||
      at.type === "ArrayExpression" ||
      at.type === "TemplateLiteral" ||
      at.type === "JSXExpressionContainer"
    ) {
      continue;
    }
    break;
  }
  return list;
}

const scrollFade = defineRule({
  create(context) {
    const reported = new Set<ESTree.Node>();
    const check = (node: ESTree.Node, text: string) => {
      if (!scrollingClass.test(text)) {
        return;
      }
      const list = classListOf(node);
      if (
        reported.has(list) ||
        scrollFadeChoice.test(context.sourceCode.getText(list))
      ) {
        return;
      }
      reported.add(list);
      context.report({ messageId: "scrollFade", node });
    };
    return {
      Literal(node) {
        if (typeof node.value === "string") {
          check(node, node.value);
        }
      },
      TemplateElement(node) {
        check(node, node.value.raw);
      },
    };
  },
  meta: {
    messages: {
      scrollFade:
        "A scroller fades out at an edge with more past it (docs/principles/scroll-edges-fade.md). Add scroll-fade-y or scroll-fade-x, scroll-fade-b under a sticky heading, or scroll-fade-none where it should end at a hard edge: a document page, a grid with frozen headers, or a scroller that draws its own background or border, which the mask would fade too (put the fade on a scroller inside that box instead).",
    },
    schema: [],
    type: "suggestion",
  },
});

const chmodCallees = new Set(["chmod", "chmodSync", "lchmod", "lchmodSync"]);

/**
 * Whether `node` runs only off Windows: inside an `it`, `test` or
 * `describe` given `.skipIf`/`.runIf` on the platform, or under an `if` or
 * `?:` that reads it.
 */
function guardedOffWindows(context: Context, node: ESTree.Node) {
  const readsPlatform = (test: ESTree.Node) =>
    /win32|process\.platform/.test(context.sourceCode.getText(test));
  for (let at = node.parent; at; at = at.parent) {
    if (
      (at.type === "IfStatement" || at.type === "ConditionalExpression") &&
      readsPlatform(at.test)
    ) {
      return true;
    }
    if (
      at.type === "CallExpression" &&
      at.callee.type === "CallExpression" &&
      at.callee.callee.type === "MemberExpression" &&
      at.callee.callee.property.type === "Identifier" &&
      (at.callee.callee.property.name === "skipIf" ||
        at.callee.callee.property.name === "runIf") &&
      at.callee.arguments.some(readsPlatform)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * A test that takes away a file's or folder's read permission with chmod
 * runs on Windows too, where that mode refuses nothing, so the test passes
 * on macOS and fails on Windows CI.
 */
const noChmodDenialOnWindows = defineRule({
  create(context) {
    return {
      CallExpression(node) {
        const { callee } = node;
        const name =
          callee.type === "Identifier"
            ? callee.name
            : callee.type === "MemberExpression" &&
                callee.property.type === "Identifier"
              ? callee.property.name
              : undefined;
        const mode = node.arguments[1];
        if (
          name === undefined ||
          !chmodCallees.has(name) ||
          mode?.type !== "Literal" ||
          typeof mode.value !== "number" ||
          (mode.value & 0o400) !== 0 ||
          guardedOffWindows(context, node)
        ) {
          return;
        }
        context.report({ messageId: "chmodDenial", node });
      },
    };
  },
  meta: {
    messages: {
      chmodDenial:
        'Windows has no mode that takes away read permission, so this chmod refuses nothing there and the test fails on Windows CI. Run the test only off Windows: it.skipIf(process.platform === "win32") (or describe.skipIf), or stub the read that should fail.',
    },
    schema: [],
    type: "problem",
  },
});

/** A value with its casts and parentheses taken off. */
const bare = (node: ESTree.Node | null | undefined): ESTree.Node | undefined =>
  node?.type === "TSAsExpression" ||
  node?.type === "TSSatisfiesExpression" ||
  node?.type === "ParenthesizedExpression"
    ? bare(node.expression)
    : (node ?? undefined);

/** What a function answers: its expression, or what each `return` of its own gives. */
const answersOf = (fn: FunctionNode): (ESTree.Node | undefined)[] =>
  fn.body?.type === "BlockStatement"
    ? fn.body.body.flatMap((statement) =>
        statement.type === "ReturnStatement" ? [bare(statement.argument)] : [],
      )
    : [bare(fn.body)];

/**
 * A mock of the RPC client made by hand: written out route by route, which
 * fails the day what it stands under reads one more route, or built by a
 * function of the test's own, which answers as oRPC does only as far as
 * whoever wrote it knew.
 */
const noHandmadeRpcMock = defineRule({
  create(context) {
    return {
      CallExpression(node) {
        const { callee } = node;
        if (
          callee.type !== "MemberExpression" ||
          callee.object.type !== "Identifier" ||
          callee.object.name !== "vi" ||
          callee.property.type !== "Identifier" ||
          !["doMock", "mock"].includes(callee.property.name)
        ) {
          return;
        }
        const [first, factory] = node.arguments;
        const source =
          first?.type === "ImportExpression" ? first.source : first;
        if (
          source?.type !== "Literal" ||
          typeof source.value !== "string" ||
          !/(?:^|\/)rpc\/client$/.test(source.value) ||
          !isFunction(factory)
        ) {
          return;
        }
        // One laid over the real client takes it from `importOriginal`.
        const isOverReal = factory.params.length > 0;
        const isByHand = (value: ESTree.Node | undefined) =>
          value?.type === "Identifier" ||
          value?.type === "ObjectExpression" ||
          (!isOverReal &&
            value?.type === "CallExpression" &&
            value.callee.type === "Identifier" &&
            value.callee.name !== "fakeRpcClient");
        for (const answer of answersOf(factory)) {
          if (answer?.type !== "ObjectExpression") {
            continue;
          }
          for (const property of answer.properties) {
            if (
              property.type === "Property" &&
              property.key.type === "Identifier" &&
              property.key.name === "rpcClient" &&
              isByHand(bare(property.value))
            ) {
              context.report({ messageId: "byHand", node: property });
            }
          }
        }
      },
    };
  },
  meta: {
    messages: {
      byHand:
        'A client made by hand lacks the routes it does not name and treats query options unlike oRPC, so the test fails when the code under it reads one more. Use `async () => ({ rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({ ...routes }) })`: every route not named waits for an answer, and the second argument answers routes by path.',
    },
    schema: [],
    type: "problem",
  },
});

/** The innermost function a node is in. */
const functionAround = (node: ESTree.Node): FunctionNode | undefined => {
  let at: ESTree.Node | null | undefined = node.parent;
  while (at && !isFunction(at)) {
    at = at.parent;
  }
  return at ?? undefined;
};

/**
 * A wait on the clock in a test: a promise settled by a timer, or the timer
 * `node:timers/promises` gives. No delay at all only lets queued work run.
 */
const noRealWait = defineRule({
  create(context) {
    const sites = ratchet(context, "no-real-wait");
    const sleeps = new Set<string>();
    const isDelay = (delay: ESTree.Node | undefined) =>
      delay !== undefined && !(delay.type === "Literal" && delay.value === 0);
    return {
      CallExpression(node) {
        if (node.callee.type !== "Identifier") {
          return;
        }
        if (sleeps.has(node.callee.name)) {
          if (isDelay(node.arguments[0])) {
            sites.add("wait", node);
          }
          return;
        }
        if (node.callee.name !== "setTimeout" || !isDelay(node.arguments[1])) {
          return;
        }
        const around = functionAround(node)?.parent;
        if (
          around?.type === "NewExpression" &&
          around.callee.type === "Identifier" &&
          around.callee.name === "Promise"
        ) {
          sites.add("wait", node);
        }
      },
      ImportDeclaration(node) {
        if (node.source.value !== "node:timers/promises") {
          return;
        }
        for (const specifier of node.specifiers) {
          if (
            specifier.type === "ImportSpecifier" &&
            specifier.imported.type === "Identifier" &&
            specifier.imported.name === "setTimeout"
          ) {
            sleeps.add(specifier.local.name);
          }
        }
      },
      "Program:exit": sites.report,
    };
  },
  meta: {
    messages: {
      fewer:
        "This file has {{count}} real waits where {{allowed}} are recorded. Lower its count under studio/no-real-wait in this package's .oxlintrc.json, or drop the entry at none.",
      wait: "This waits on the clock, which is too short on a busy machine and too long on every other ({{count}} real waits here, {{allowed}} recorded). Wait for the thing itself with vi.waitFor or expect.poll, pass the product's delay in, or use fake timers. To show that nothing happens, wait for something that happens after it would have. A wait with none of those takes `// oxlint-disable-next-line studio/no-real-wait -- <why>`.",
    },
    schema: RATCHET_SCHEMA,
    type: "problem",
  },
});

/** The string methods that ask whether a text has some words in it. */
const TEXT_TESTS = new Set(["endsWith", "includes", "indexOf", "startsWith"]);

/** Two English words in a row, which prose has and a path, key or code rarely does. */
const PHRASE = /(?<![\w./\\<-])[a-z']{2,}\??,? \(?[a-z']{2,}/i;

/**
 * Three or more whole words to find somewhere in a text:
 * `\b(?:found|listed|read)\b`. One anchored at both ends tests a value that
 * is one of them, such as a CSS keyword.
 */
const WORD_LIST = /\\b(?:\(\?:|\()[a-z]{3,}(?:\|[a-z]{3,}){2,}\)(?:\\b|\$)/i;

/** A pattern's own text, with what stands between words as a space and no groups or classes. */
const proseOf = (pattern: string) =>
  pattern
    .replaceAll(/\\s[+*?]?/g, " ")
    .replaceAll(/\[(?:\\.|[^\]\\])*\][+*?]?/g, "|")
    .replaceAll(/\\[bBdDwWSnrtu]/g, "|")
    .replaceAll(/\(\?<?[=!:]/g, "(");

/**
 * Code that decides something by finding English words in a text. A person
 * writes in any language and any wording, a model words an answer as it likes,
 * and a program translates its messages or rewords them in its next version,
 * so each such test is wrong for someone, silently. SQL is no test: only the
 * methods that search a text count. The places from before the rule are a
 * ratchet.
 */
const noWordMatching = defineRule({
  create(context) {
    const sites = ratchet(context, "no-word-matching");
    return {
      Literal(node) {
        if ("regex" in node) {
          const { pattern } = node.regex;
          if (PHRASE.test(proseOf(pattern)) || WORD_LIST.test(pattern)) {
            sites.add("words", node);
          }
          return;
        }
        const call = node.parent;
        if (
          typeof node.value === "string" &&
          call.type === "CallExpression" &&
          call.arguments[0] === node &&
          call.callee.type === "MemberExpression" &&
          call.callee.property.type === "Identifier" &&
          TEXT_TESTS.has(call.callee.property.name) &&
          PHRASE.test(node.value)
        ) {
          sites.add("words", node);
        }
      },
      "Program:exit": sites.report,
    };
  },
  meta: {
    messages: {
      fewer:
        "This file matches words in {{count}} places where {{allowed}} are recorded. Lower its count under studio/no-word-matching in this package's .oxlintrc.json, or drop the entry at none.",
      words:
        "This decides something by finding English words in a text ({{count}} places here, {{allowed}} recorded), which fails silently when the text is reworded or in another language. For what a person or model means, have the model say it in a field of its own; for a program, read its exit status, error code or machine-readable output. Where none exists, `// oxlint-disable-next-line studio/no-word-matching -- <whose text this is, and what it has instead of a code>`.",
    },
    schema: RATCHET_SCHEMA,
    type: "problem",
  },
});

const PROGRAM_RUNNERS = new Set(["execShim", "programRunner", "runNative"]);

/**
 * A shell command that starts a program some other way than
 * `defineNativeCommand`. It works, and collects whatever is piped into it in
 * the app's memory, which nothing shows until someone pipes in a video.
 */
const nativeCommandHelper = defineRule({
  create(context) {
    const home = /\/shell-commands\/(?:exec-shim|pipe-stage)\.ts$/;
    if (home.test(context.filename.replaceAll("\\", "/"))) {
      return {};
    }
    return {
      ImportSpecifier(node) {
        if (
          node.imported.type === "Identifier" &&
          PROGRAM_RUNNERS.has(node.imported.name)
        ) {
          context.report({
            data: { name: node.imported.name },
            messageId: "ownRunner",
            node,
          });
        }
      },
    };
  },
  meta: {
    messages: {
      ownRunner:
        "A command that runs a program with {{name}} collects what is piped into it in the app's memory. Define it with defineNativeCommand (shell-commands/pipe-stage.ts) and start the program with the `run` it is given, which streams. A program that is never piped anything takes `// oxlint-disable-next-line studio/native-command-helper -- <why>`.",
    },
    schema: [],
    type: "problem",
  },
});

/** A name that says it holds a path, for a split on "/", which addresses and model ids have too. */
const pathName = /(?:path|folder|dir|file|filename)$/i;
const eitherSlash = /^\[(?:\/\\\\|\\\\\/|\\\/\\\\|\\\\\\\/)\]\+?$/;
/** What a person reads of a control, a toast, a row or a dialog. */
const shownKeys = new Set([
  "aria-label",
  "body",
  "context",
  "description",
  "detail",
  "heading",
  "label",
  "line",
  "message",
  "placeholder",
  "text",
  "title",
  "tooltip",
]);

/** The last identifier of `a.b.c`, through optional chaining. */
const lastIdentifier = (node: ESTree.Node): string | undefined =>
  node.type === "Identifier"
    ? node.name
    : node.type === "MemberExpression" && node.property.type === "Identifier"
      ? node.property.name
      : node.type === "ChainExpression"
        ? lastIdentifier(node.expression)
        : undefined;

/** Whether a call splits a path into its names. */
const splitsPath = (node: ESTree.Node): boolean => {
  if (node.type !== "CallExpression") {
    return false;
  }
  if (node.callee.type === "Identifier" && node.callee.name === "segmentsOf") {
    return true;
  }
  const [by] = node.arguments;
  if (
    node.callee.type !== "MemberExpression" ||
    lastIdentifier(node.callee) !== "split" ||
    by?.type !== "Literal"
  ) {
    return false;
  }
  return "regex" in by
    ? eitherSlash.test(by.regex.pattern)
    : by.value === "/" &&
        pathName.test(lastIdentifier(node.callee.object) ?? "");
};

/** Whether what an expression comes to is read on screen: words around it, an element's text, or a prop or field that is shown. */
const isShown = (node: ESTree.Node): boolean => {
  const { parent } = node;
  switch (parent?.type) {
    case "ConditionalExpression": {
      return parent.test !== node && isShown(parent);
    }
    case "LogicalExpression": {
      return isShown(parent);
    }
    case "JSXExpressionContainer": {
      const on = parent.parent;
      return on.type === "JSXAttribute"
        ? on.name.type === "JSXIdentifier" && shownKeys.has(on.name.name)
        : true;
    }
    case "Property": {
      return (
        parent.value === node &&
        parent.key.type === "Identifier" &&
        shownKeys.has(parent.key.name)
      );
    }
    case "TemplateLiteral": {
      return parent.quasis.some(({ value }) => /[“”\s]/u.test(value.raw));
    }
    default: {
      return false;
    }
  }
};

/**
 * A folder's name on disk is not always its name: iCloud Drive is
 * `com~apple~CloudDocs`, and Google Drive's folder has the person's address
 * in it. `shownName` knows, and each screen that took the last name off a
 * path for itself showed those.
 */
const shownNameRule = defineRule({
  create(context) {
    if (
      /\/(?:folder-paths|host-path)\.ts$/.test(
        context.filename.replaceAll("\\", "/"),
      )
    ) {
      return {};
    }
    return {
      CallExpression(node) {
        const { callee } = node;
        if (callee.type === "MemberExpression") {
          const method = lastIdentifier(callee);
          const [first] = node.arguments;
          if (
            (method === "pop" ||
              method === "findLast" ||
              (method === "at" &&
                first?.type === "UnaryExpression" &&
                first.argument.type === "Literal" &&
                first.argument.value === 1)) &&
            splitsPath(callee.object)
          ) {
            context.report({ messageId: "byHand", node });
            return;
          }
        }
        const isOnDisk =
          callee.type === "Identifier" && callee.name === "nameOnDisk";
        const isBasename = lastIdentifier(callee) === "basename";
        if (
          (isOnDisk && isShown(node)) ||
          // Logs and temporary files are named with `basename` too, so only
          // a name in the app's own quotes counts.
          (isBasename &&
            node.parent.type === "TemplateLiteral" &&
            node.parent.quasis.some(({ value }) => value.raw.endsWith("“")))
        ) {
          context.report({ messageId: "onDisk", node });
        }
      },
    };
  },
  meta: {
    messages: {
      byHand:
        "This takes a file's or folder's name off its path by hand, which shows iCloud Drive as com~apple~CloudDocs. Use shownName (@instrument-org/shared) for a name a person reads, or nameOnDisk for one to join, compare or select by. Something that only looks like a path takes `// oxlint-disable-next-line studio/shown-name -- <what it is>`.",
      onDisk:
        "This shows a person a file's or folder's name on disk, which for iCloud Drive is com~apple~CloudDocs. Use shownName (@instrument-org/shared).",
    },
    schema: [],
    type: "problem",
  },
});

const LOCALE_METHODS = new Set([
  "toLocaleDateString",
  "toLocaleString",
  "toLocaleTimeString",
]);
const LOCALE_FORMATTERS = new Set([
  "DateTimeFormat",
  "NumberFormat",
  "RelativeTimeFormat",
]);

/** Whether a locale argument leaves the region out: none, `undefined`, `[]` or a fixed one. */
const ignoresRegion = (locale: ESTree.Node | undefined) =>
  locale === undefined ||
  (locale.type === "Identifier" && locale.name === "undefined") ||
  (locale.type === "ArrayExpression" && locale.elements.length === 0) ||
  constantText(locale) !== undefined;

/**
 * `displayLocaleFor` is the locale the app writes dates and numbers in. A
 * formatter given none follows the OS language, which writes a German month
 * inside an English sentence; a fixed one writes 3:40 PM beside a list that
 * says 15:40. An amount of money is left alone, since a price is written in
 * its currency's own way, and so is a formatter made only to ask the zone.
 */
const displayLocaleRule = defineRule({
  create(context) {
    const checkFormatter = (
      node: ESTree.CallExpression | ESTree.NewExpression,
    ) => {
      const { callee } = node;
      const [locale, options] = node.arguments;
      if (
        callee.type !== "MemberExpression" ||
        callee.object.type !== "Identifier" ||
        callee.object.name !== "Intl" ||
        !LOCALE_FORMATTERS.has(lastIdentifier(callee) ?? "") ||
        !ignoresRegion(locale) ||
        (node.parent.type === "MemberExpression" &&
          lastIdentifier(node.parent) === "resolvedOptions") ||
        isMoney(options)
      ) {
        return;
      }
      context.report({ messageId: "ignoresRegion", node });
    };
    return {
      CallExpression(node) {
        const { callee } = node;
        if (
          callee.type === "MemberExpression" &&
          LOCALE_METHODS.has(lastIdentifier(callee) ?? "") &&
          ignoresRegion(node.arguments[0]) &&
          !isMoney(node.arguments[1])
        ) {
          context.report({ messageId: "ignoresRegion", node });
          return;
        }
        checkFormatter(node);
      },
      ImportDeclaration(node) {
        const from = node.source.value;
        if (
          from === "date-fns/format" ||
          (from === "date-fns" &&
            node.specifiers.some(
              (specifier) =>
                specifier.type === "ImportSpecifier" &&
                specifier.imported.type === "Identifier" &&
                specifier.imported.name === "format",
            ))
        ) {
          context.report({ messageId: "fixedPattern", node });
        }
      },
      NewExpression: checkFormatter,
    };
  },
  meta: {
    messages: {
      fixedPattern:
        "date-fns' format writes a date in one fixed order and a 12-hour clock whatever region the computer is set to. Use client/lib/date-words, or toLocaleDateString and its siblings with displayLocale. Text no person reads takes `// oxlint-disable-next-line studio/display-locale -- <who reads it>`.",
      ignoresRegion:
        "This date or number ignores the region the computer is set to. Pass displayLocale (client/lib/display-locale) in a window, systemDisplayLocale() in main, or take the locale as an argument in shared code. Text no person reads, or whose format is fixed, takes `// oxlint-disable-next-line studio/display-locale -- <who reads it>`.",
    },
    schema: [],
    type: "problem",
  },
});

/** Whether a formatter's options write an amount of money. */
const isMoney = (options: ESTree.Node | undefined) =>
  options?.type === "ObjectExpression" &&
  options.properties.some(
    (property) =>
      property.type === "Property" &&
      property.key.type === "Identifier" &&
      property.key.name === "currency",
  );

/** Words a menu item writes small unless they open it, as macOS menus do. */
const SMALL_WORDS = new Set(
  "a an and as at but by for from in into it nor of off on or out per the to up via vs with".split(
    " ",
  ),
);

/** The first word of `text` a title would capitalize and this one does not. */
function lowercaseWord(text: string, opensLabel: boolean): string | undefined {
  return text
    .trim()
    .split(/\s+/)
    .find(
      (word, index) =>
        // All lowercase, so names written their own way (iCloud, macOS) and
        // anything with a digit, dot or slash in it is left alone.
        /^[“(]?\p{Ll}+[…,)”:]*$/u.test(word) &&
        !(SMALL_WORDS.has(word) && !(opensLabel && index === 0)),
    );
}

const menuItemName =
  /(?:MenuItem|MenuSubTrigger|MenuCheckboxItem|MenuRadioItem)$/;

/** The strings an expression can come out as, where they are written in place. */
function writtenStrings(node: ESTree.Node | null | undefined): ESTree.Node[] {
  switch (node?.type) {
    case "ConditionalExpression": {
      return [
        ...writtenStrings(node.consequent),
        ...writtenStrings(node.alternate),
      ];
    }
    case "JSXExpressionContainer":
    case "ParenthesizedExpression": {
      return writtenStrings(node.expression);
    }
    case "JSXText":
    case "Literal":
    case "TemplateLiteral": {
      return [node];
    }
    case "LogicalExpression": {
      return [...writtenStrings(node.left), ...writtenStrings(node.right)];
    }
    default: {
      return [];
    }
  }
}

const textPieces = (node: ESTree.Node): string[] =>
  node.type === "JSXText"
    ? [node.value]
    : node.type === "TemplateLiteral"
      ? node.quasis.map(({ value }) => value.cooked ?? value.raw)
      : [constantText(node) ?? ""];

/**
 * Menu items are in title case, as macOS menus are ("Copy Sign-in Link"),
 * and everything else in the app in sentence case, which is how a menu item
 * written beside other copy comes out wrong. A disabled row that only says
 * something ("No closed tabs") is a sentence. With `labels`, a `label` in the
 * file is a menu item's too, for the files that list a menu's rows as data.
 */
const menuTitleCase = defineRule({
  create(context) {
    const [{ labels = false } = {}] = context.options as [
      { labels?: boolean }?,
    ];
    const check = (nodes: readonly ESTree.Node[]) => {
      for (const node of nodes) {
        const word = textPieces(node)
          .map((text, index) => lowercaseWord(text, index === 0))
          .find((found) => found !== undefined);
        if (word !== undefined) {
          context.report({ data: { word }, messageId: "lowercase", node });
        }
      }
    };
    return {
      JSXElement(node) {
        const { attributes, name } = node.openingElement;
        if (
          !menuItemName.test(jsxNameOf(name)) ||
          attributes.some(
            (attribute) =>
              attribute.type === "JSXAttribute" &&
              attribute.name.name === "disabled" &&
              attribute.value === null,
          )
        ) {
          return;
        }
        // Text after a name in braces goes on from it, so only the first
        // piece opens the label.
        check(node.children.flatMap(writtenStrings));
      },
      Property(node) {
        if (
          labels &&
          !node.computed &&
          node.key.type === "Identifier" &&
          node.key.name === "label"
        ) {
          check(writtenStrings(node.value));
        }
      },
    };
  },
  meta: {
    messages: {
      lowercase:
        "Menu items are in title case, so “{{word}}” takes a capital (UI copy, AGENTS.md). A row that isn't an action takes `disabled`, or `// oxlint-disable-next-line studio/menu-title-case -- <what it is>`.",
    },
    schema: [
      {
        additionalProperties: false,
        properties: { labels: { type: "boolean" } },
        type: "object",
      },
    ],
    type: "problem",
  },
});

/**
 * Names the product has settled (Terms, AGENTS.md), each with the one it
 * replaces. "An agent" is somebody else's ("Copy for an Agent") and stays. Only wordings that are wrong wherever a person reads them: "log
 * in" to the computer itself is the system's own phrase and stays.
 */
const SETTLED_TERMS: readonly { say: string; wrong: RegExp }[] = [
  { say: "Instrument (APP_NAME)", wrong: /\bthe agent\b/iu },
  {
    say: "sign in, sign out or signed in",
    wrong:
      /\blog(?:ged|ging)?\s+(?:out\b|in\b(?!\s+to\s+(?:this|your)\s+(?:computer|Mac|PC)))/iu,
  },
  {
    say: "Instrument’s AI models",
    wrong: /\b(?:our|Instrument[’']s) models\b/iu,
  },
  { say: "default model", wrong: /\bmain model\b/iu },
  { say: "task", wrong: /\bbackground tasks?\b/iu },
  {
    say: "chat, which is what a person starts",
    wrong: /\b(?:your|a new|(?:your|an)?other) tasks?\b/iu,
  },
  {
    say: "restore or restored",
    wrong: /\bput(?:\s+(?:it|that|them|the(?:\s+\w+){1,3}))?\s+back\b/iu,
  },
];

/**
 * Phrases the copy rules say to avoid (What to avoid, AGENTS.md), each with
 * what to write. Narrow on purpose: "keep editing" and "keep both" pass, and
 * so does "already", which app copy often needs.
 */
const AVOIDED_PHRASES: readonly { say: string; wrong: RegExp }[] = [
  { say: "the place, or cut it", wrong: /\bfrom there\b/iu },
  {
    say: "“stays on”, “stored” or “saved”",
    wrong: /\b(?:kept|held) (?:on|in|inside|at|locally)\b/iu,
  },
  {
    say: "“store”, “save” or “have”",
    wrong:
      /\b(?:do not|don[’']t|does not|doesn[’']t|never) (?:keep|hold)\b(?! (?:a record|track|up|going|running|working|you)\b)/iu,
  },
  {
    say: "“is in”, “is on” or “saved in”",
    wrong:
      /(?<!\b(?:you|who|people|where) )\b(?:lives?|sits?) (?:in|on|inside) (?:your|the|a|our|its)\b/iu,
  },
  {
    say: "“connects to” or “sends”",
    wrong: /\b(?:(?:talks|speaks) (?:directly |straight )?to|talk to its)\b/iu,
  },
  {
    say: "“has”, “lists” or “shows”",
    wrong: /\b(?:Instrument|the app|it) (?:already )?knows\b/iu,
  },
  {
    say: "what is deleted: “The saved key will be deleted.”",
    wrong: /\bforgets?\b/iu,
  },
  { say: "“Couldn’t …”", wrong: /^(?:Error|Failed to|Unable to) \w+/u },
];

/** Names of the props and fields that hold words a person reads. */
const READ_KEYS =
  /^(?:alt|aria-label|body|caption|cause|confirmLabel|description|detail|heading|label|line|message|notice|placeholder|settings|sub|subtitle|text|title|tooltip)$/;

/** Whether `node` is written where a person reads it: in JSX, in a prop or field that holds words, or in a toast. */
function isRead(node: ESTree.Node): boolean {
  let carried = node;
  while (carried.parent && passThrough.has(carried.parent.type)) {
    carried = carried.parent;
  }
  const holder = carried.parent;
  switch (holder?.type) {
    case "CallExpression": {
      const { callee } = holder;
      return (
        callee.type === "MemberExpression" &&
        callee.object.type === "Identifier" &&
        callee.object.name === "toast"
      );
    }
    case "JSXAttribute": {
      return (
        typeof holder.name.name === "string" && READ_KEYS.test(holder.name.name)
      );
    }
    case "JSXExpressionContainer": {
      return holder.parent.type === "JSXAttribute" ? isRead(holder) : true;
    }
    case "Property": {
      return (
        holder.value === carried &&
        ((holder.key.type === "Identifier" &&
          READ_KEYS.test(holder.key.name)) ||
          isInWordsTable(holder))
      );
    }
    case "ReturnStatement": {
      return READ_FUNCTION.test(functionNameAround(holder));
    }
    default: {
      return isInWordsTable(carried);
    }
  }
}

/** A table of words a person reads, by its name: `PERMISSION_LINES`, `FEATURE_WORDS`. */
const WORDS_TABLE = /_(?:COPY|LABELS|LINES|TITLES|WORDS)$/;

/** A function that answers words a person reads, by its name: `readyLine`. */
const READ_FUNCTION = /(?:Label|Line|Sentence|Title|Words)$/;

/** Whether `node` is in the arrays and objects of a table of words. */
function isInWordsTable(node: ESTree.Node): boolean {
  let at: ESTree.Node | null = node.parent;
  while (
    at?.type === "ArrayExpression" ||
    at?.type === "ObjectExpression" ||
    at?.type === "Property" ||
    at?.type === "TSAsExpression" ||
    at?.type === "TSSatisfiesExpression"
  ) {
    at = at.parent;
  }
  return (
    at?.type === "VariableDeclarator" &&
    at.id.type === "Identifier" &&
    WORDS_TABLE.test(at.id.name)
  );
}

/** The name of the function declaration `node` is in, or none. */
function functionNameAround(node: ESTree.Node): string {
  let at: ESTree.Node | null = node;
  while (at && at.type !== "FunctionDeclaration") {
    if (
      at.type === "ArrowFunctionExpression" ||
      at.type === "FunctionExpression"
    ) {
      return "";
    }
    at = at.parent;
  }
  return at?.id?.name ?? "";
}

/** What stands in for a value whose words the rule can't read, so a phrase never matches across it. */
const UNKNOWN = "\u0000";

/** A piece of a line as it reads, the product's name filled in. */
const saidBy = (node: ESTree.Node | undefined): string =>
  node?.type === "Identifier" && node.name === "APP_NAME"
    ? "Instrument"
    : UNKNOWN;

const settledTerms = defineRule({
  create(context) {
    const check = (node: ESTree.Node, text: string) => {
      const line = text.replaceAll(/\s+/g, " ");
      for (const { say, wrong } of SETTLED_TERMS) {
        const word = wrong.exec(line)?.[0];
        if (word !== undefined) {
          context.report({ data: { say, word }, messageId: "term", node });
        }
      }
      for (const { say, wrong } of AVOIDED_PHRASES) {
        const word = wrong.exec(line)?.[0];
        if (word !== undefined) {
          context.report({ data: { say, word }, messageId: "phrase", node });
        }
      }
    };
    return {
      // An element's words and a template's are read whole, so a phrase
      // around the product's name ({APP_NAME}’s models) is one.
      "JSXElement, JSXFragment"(node: ESTree.JSXElement | ESTree.JSXFragment) {
        const { children } = node;
        const first = children.find((child) => child.type === "JSXText");
        if (first) {
          check(
            first,
            children
              .map((child) =>
                child.type === "JSXText"
                  ? child.value
                  : child.type === "JSXExpressionContainer"
                    ? saidBy(child.expression)
                    : UNKNOWN,
              )
              .join(""),
          );
        }
      },
      Literal(node) {
        if (typeof node.value === "string" && isRead(node)) {
          check(node, node.value);
        }
      },
      TemplateLiteral(node) {
        if (isRead(node)) {
          check(
            node,
            node.quasis
              .map(
                ({ value }, index) =>
                  (value.cooked ?? value.raw) +
                  (index < node.expressions.length
                    ? saidBy(node.expressions[index])
                    : ""),
              )
              .join(""),
          );
        }
      },
    };
  },
  meta: {
    messages: {
      phrase:
        "App copy avoids “{{word}}”: write {{say}} (What to avoid, AGENTS.md). A line a person chose, or another product's own words, takes `// oxlint-disable-next-line studio/settled-terms -- <whose words>`.",
      term: "The app doesn't say “{{word}}”: write {{say}} (Terms, AGENTS.md). Another product's own words, or text the agent reads, take `// oxlint-disable-next-line studio/settled-terms -- <whose words>`.",
    },
    schema: [],
    type: "problem",
  },
});

/** The function at a file's top level a node is in, and what the file exports it as. */
const exportedFunctionAround = (node: ESTree.Node, program: ESTree.Program) => {
  let fn: FunctionNode | undefined;
  for (let at: ESTree.Node | null = node; at; at = at.parent) {
    if (isFunction(at)) {
      fn = at;
    }
  }
  const declared =
    fn?.type === "ArrowFunctionExpression" || fn?.type === "FunctionExpression"
      ? fn.parent
      : fn;
  if (
    !fn ||
    (declared?.type !== "FunctionDeclaration" &&
      declared?.type !== "VariableDeclarator") ||
    declared.id?.type !== "Identifier"
  ) {
    return;
  }
  const { name } = declared.id;
  const statement =
    declared.type === "VariableDeclarator" ? declared.parent : declared;
  const isExported =
    statement.parent?.type === "ExportNamedDeclaration" ||
    statement.parent?.type === "ExportDefaultDeclaration" ||
    program.body.some(
      (each) =>
        each.type === "ExportNamedDeclaration" &&
        each.specifiers.some(
          ({ local }) => local.type === "Identifier" && local.name === name,
        ),
    );
  return isExported ? { fn, name } : undefined;
};

/**
 * An exported function that keeps what it is handed in its module, for other
 * functions to read later: a second process-wide config under a name of its
 * own. What it is handed counts when it is kept as it came, one of its
 * members, inside an object or array, or by a function that reads it. A
 * value worked out from it by a call is a module's own state and does not
 * count, nor does a Map's entry. The functions that rightly do it are listed
 * by file and name in the package's `.oxlintrc.json`, each with its reason,
 * and one listed that no longer does is reported too.
 */
const noInstalledValue = defineRule({
  create(context) {
    const path = context.filename.replaceAll("\\", "/");
    // `as`: the rule's own schema, which `context.options` does not carry.
    const [listed = {}] = context.options as [
      Record<string, Record<string, string>>?,
    ];
    const allowed =
      Object.entries(listed).find(([file]) => path.endsWith(`/${file}`))?.[1] ??
      {};
    const { sourceCode } = context;
    const installs: { name: string; node: ESTree.Node }[] = [];

    const variableOf = (node: ESTree.Node, name: string) => {
      for (
        let scope: null | ReturnType<typeof sourceCode.getScope> =
          sourceCode.getScope(node);
        scope;
        scope = scope.upper
      ) {
        const variable = scope.set.get(name);
        if (variable) {
          return variable;
        }
      }
      return;
    };
    /** Whether `node`'s value holds something `fn` was handed. */
    const holdsParameter = (
      node: ESTree.Node | null | undefined,
      fn: FunctionNode,
    ): boolean => {
      const holds = (each: ESTree.Node | null | undefined) =>
        holdsParameter(each, fn);
      const value = bare(node);
      switch (value?.type) {
        case "ArrayExpression": {
          return value.elements.some(holds);
        }
        case "ArrowFunctionExpression":
        case "FunctionExpression": {
          return (
            sourceCode.scopeManager
              .acquire(value)
              ?.through.some(({ resolved }) =>
                resolved?.defs.some(
                  (def) => def.type === "Parameter" && def.node === fn,
                ),
              ) ?? false
          );
        }
        case "AwaitExpression":
        case "SpreadElement": {
          return holds(value.argument);
        }
        case "ConditionalExpression": {
          return holds(value.consequent) || holds(value.alternate);
        }
        case "Identifier": {
          const def = variableOf(value, value.name)?.defs[0];
          return (
            def !== undefined &&
            ((def.type === "Parameter" && def.node === fn) ||
              // A name of the function's own for it.
              (def.node.type === "VariableDeclarator" &&
                def.parent?.type === "VariableDeclaration" &&
                def.parent.kind === "const" &&
                functionAround(def.node) !== undefined &&
                holds(def.node.init)))
          );
        }
        case "LogicalExpression": {
          return holds(value.left) || holds(value.right);
        }
        case "MemberExpression":
        case "TSNonNullExpression": {
          return holds(
            value.type === "MemberExpression" ? value.object : value.expression,
          );
        }
        case "ObjectExpression": {
          return value.properties.some((each) =>
            holds(each.type === "SpreadElement" ? each : each.value),
          );
        }
        default: {
          return false;
        }
      }
    };

    return {
      AssignmentExpression(node) {
        let target: ESTree.Node = node.left;
        while (target.type === "MemberExpression") {
          target = target.object;
        }
        if (target.type !== "Identifier" || !functionAround(node)) {
          return;
        }
        const def = variableOf(target, target.name)?.defs[0];
        if (def?.type !== "Variable" || functionAround(def.node)) {
          return;
        }
        const around = exportedFunctionAround(node, sourceCode.ast);
        if (around && holdsParameter(node.right, around.fn)) {
          installs.push({ name: around.name, node });
        }
      },
      "Program:exit"(node) {
        for (const each of installs) {
          if (!Object.hasOwn(allowed, each.name)) {
            context.report({
              data: { name: each.name },
              messageId: "installed",
              node: each.node,
            });
          }
        }
        for (const name of Object.keys(allowed)) {
          if (!installs.some((each) => each.name === name)) {
            context.report({ data: { name }, messageId: "stale", node });
          }
        }
      },
    };
  },
  meta: {
    messages: {
      installed:
        "{{name}} keeps what it is handed in this module, where other functions read it with nothing in their signatures to say so. Hand the value to the function that uses it. A folder, the device or a program's path belongs in WorkspacePlaces. A value that is rightly one for the whole process goes under studio/no-installed-value in the package's .oxlintrc.json, by file and function, with its reason.",
      stale:
        "{{name}} is listed under studio/no-installed-value in the package's .oxlintrc.json and keeps nothing it is handed. Drop its entry.",
    },
    schema: [
      {
        additionalProperties: {
          additionalProperties: { minLength: 1, type: "string" },
          type: "object",
        },
        type: "object",
      },
    ],
    type: "problem",
  },
});

/**
 * The modules the services come from whole, by any relative path: their types
 * (`WorkspaceServices`), and the running workspace's, kept for the ports that
 * serve it (`hostContext`).
 */
const SERVICES_MODULE = /(?:^|\/)(?:host-context|workspace-services)(?:\.ts)?$/;

/**
 * An import of the workspace's services taken whole, outside the files listed in `.oxlintrc.json`: the ones that start work and
 * hand each thing below them the areas it uses. A listed file that no longer
 * imports them fails too.
 */
const noServicesBelowEntries = defineRule({
  create(context) {
    const path = context.filename.replaceAll("\\", "/");
    // `as`: the rule's own schema, which `context.options` does not carry.
    const [listed = []] = context.options as [string[]?];
    const file = listed.find((each) => path.endsWith(`/${each}`));
    const imports: ESTree.Node[] = [];
    const check = (node: ESTree.Node, source: ESTree.Node | null) => {
      if (
        source?.type === "Literal" &&
        typeof source.value === "string" &&
        SERVICES_MODULE.test(source.value)
      ) {
        imports.push(node);
      }
    };
    return {
      ExportAllDeclaration(node) {
        check(node, node.source);
      },
      ExportNamedDeclaration(node) {
        check(node, node.source);
      },
      ImportDeclaration(node) {
        check(node, node.source);
      },
      ImportExpression(node) {
        check(node, node.source);
      },
      "Program:exit"(node) {
        if (file !== undefined) {
          if (imports.length === 0) {
            context.report({ data: { file }, messageId: "stale", node });
          }
          return;
        }
        for (const each of imports) {
          context.report({ messageId: "below", node: each });
        }
      },
      TSImportType(node) {
        check(node, node.source);
      },
    };
  },
  meta: {
    messages: {
      below:
        "Only what starts work takes the workspace's services whole. Take the areas or the members this code uses (BrowserConfig, Pick<ModelAccess, …>), handed on by its caller. A file that is itself a route, tool, command, machine or listener goes under studio/no-services-below-entries in the package's .oxlintrc.json.",
      stale:
        "{{file}} is listed under studio/no-services-below-entries in the package's .oxlintrc.json and does not import the workspace's services. Drop its entry.",
    },
    schema: [{ items: { type: "string" }, type: "array", uniqueItems: true }],
    type: "problem",
  },
});

/** The most names one entry re-exports. */
const MOST_NAMES = 45;

/**
 * An entry of a package that holds anything but `export { name } from`: the
 * entries are where what another package may import is read by name, one entry
 * for each part.
 */
const namedReExports = defineRule({
  create(context) {
    return {
      Program(node) {
        let count = 0;
        for (const statement of node.body) {
          if (statement.type === "ExportNamedDeclaration" && statement.source) {
            count += statement.specifiers.length;
          } else {
            context.report({ messageId: "other", node: statement });
          }
        }
        if (count > MOST_NAMES) {
          context.report({
            data: { count: String(count), most: String(MOST_NAMES) },
            messageId: "tooMany",
            node,
          });
        }
      },
    };
  },
  meta: {
    messages: {
      other:
        'An entry is a list of `export { name } from "…"` and nothing else, so it says by name what another package may import. Write each name out where this is `export *`, and put code in a module of its own the entry re-exports from.',
      tooMany:
        "This entry has {{count}} names, and {{most}} is the most. Move the ones that belong to another part of the package to that part's entry.",
    },
    type: "problem",
  },
});

export default definePlugin({
  meta: { name: "studio" },
  rules: {
    "named-re-exports": namedReExports,
    "native-command-helper": nativeCommandHelper,
    "bold-icons": boldIcons,
    "curly-apostrophes": curlyApostrophes,
    "disable-with-reason": disableWithReason,
    "display-locale": displayLocaleRule,
    "float-outside-tab": floatOutsideTab,
    "menu-title-case": menuTitleCase,
    "missing-from-presence": missingFromPresence,
    "no-bare-windows-program": noBareWindowsProgram,
    "no-chmod-denial-on-windows": noChmodDenialOnWindows,
    "no-doubled-edge": noDoubledEdge,
    "no-either-command-key": noEitherCommandKey,
    "no-import-meta-url-pathname": noImportMetaUrlPathname,
    "no-inline-state-ref": noInlineStateRef,
    "no-installed-value": noInstalledValue,
    "no-junction-following-fs": noJunctionFollowingFs,
    "no-loose-timers": noLooseTimers,
    "no-os-words": noOsWords,
    "no-handmade-rpc-mock": noHandmadeRpcMock,
    "no-pointer-hold-attribute": noPointerHoldAttribute,
    "no-raw-anchor": noRawAnchor,
    "no-read-error-as-missing": noReadErrorAsMissing,
    "no-unbounded-workspace-read": noUnboundedWorkspaceRead,
    "no-real-wait": noRealWait,
    "no-raw-webview": noRawWebview,
    "no-router-link": noRouterLink,
    "no-services-below-entries": noServicesBelowEntries,
    "no-shared-shadow-on-float": noSharedShadowOnFloat,
    "no-shell-open-path": noShellOpenPath,
    "no-silent-rpc": noSilentRpc,
    "no-stacked-doc-comments": noStackedDocComments,
    "no-sync-content-read": noSyncContentRead,
    "no-sync-file-check": noSyncFileCheck,
    "no-sync-write": noSyncWrite,
    "no-title-under-tooltip": noTitleUnderTooltip,
    "no-transition-colors": noTransitionColors,
    "no-webview-pointer-events": noWebviewPointerEvents,
    "no-whole-query-result": noWholeQueryResult,
    "no-word-matching": noWordMatching,
    "one-tooltip-provider": oneTooltipProvider,
    "scroll-fade": scrollFade,
    "settled-terms": settledTerms,
    "shown-name": shownNameRule,
    "stage-reader-opts-out": stageReaderOptsOut,
  },
});
