import { displayLocale } from "@/client/lib/display-locale";
import { type ClaimedInvite } from "@/shared/connect-outcome";
import { APP_NAME } from "@instrument-org/shared";

/** The welcome after a sign-in that claimed an invite: who it's from, what it gave, and when that ends. */
export function inviteWelcome({ endsAt, from, name, shownAs }: ClaimedInvite) {
  const gift = shownAs
    ? `${shownAs.months === 1 ? "a month" : `${shownAs.months} months`} of ${shownAs.plan.charAt(0).toUpperCase()}${shownAs.plan.slice(1)}`
    : "a free trial";
  const ends = new Date(endsAt).toLocaleDateString(displayLocale, {
    day: "numeric",
    month: "long",
  });
  return {
    line: from
      ? `${from} gave you ${gift}. It ends ${ends}.`
      : `You have ${gift}. It ends ${ends}.`,
    title: name ? `Welcome, ${name}` : `Welcome to ${APP_NAME}`,
  };
}
