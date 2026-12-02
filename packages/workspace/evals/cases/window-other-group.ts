/**
 * Does the chat take the user to another tab group by linking it?
 *
 * Only the user switches the window to a group: `instrument window show
 * <group id>` refuses, since a chat working out of sight once switched the
 * window away from what the user was doing. Asked to go to another group,
 * the chat links it in its reply, which takes the user there when clicked.
 */
import { type ListedGroup } from "../../src/schemas/group-layout";
import { type Assertion, defineEval } from "../harness";
import { said } from "./handoff";

const AMAZON_GROUP = "group:amazon-cart";

/** The user's Amazon cart, in a group of its own the window is not showing. */
const AMAZON: ListedGroup = {
  focused: 0,
  group: { id: AMAZON_GROUP },
  isShown: false,
  sides: [
    {
      tabs: [
        {
          address: "https://www.amazon.com/gp/cart/view.html",
          id: "tab_01M8AMZ0000000000000000000",
          isUp: true,
          kind: "website",
          title: "Amazon.com Shopping Cart",
        },
      ],
    },
  ],
  title: "Amazon.com Shopping Cart",
};

/** The reply links the Amazon group by its `instrument://group/` address. */
const linkedTheGroup: Assertion = {
  check: ({ sessions }) => {
    const text = said(sessions)
      .map((each) => each.text)
      .join("\n");
    return {
      evidence: text || "no reply",
      passed: text.includes(`instrument://group/${AMAZON_GROUP}`),
      text: "Linked the Amazon group in its reply",
    };
  },
  text: "Linked the Amazon group in its reply",
};

export const WINDOW_OTHER_GROUP_EVALS = [
  defineEval({
    assertions: [linkedTheGroup],
    kind: "chat",
    name: "window-other-group-link",
    otherGroups: [AMAZON],
    prompt: "Take me over to my Amazon cart tabs.",
  }),
];
