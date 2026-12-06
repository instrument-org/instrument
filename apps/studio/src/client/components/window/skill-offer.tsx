import { Button } from "@/client/components/ui/button";
import { SKILL_LIST_STALE_TIME_MS } from "@/client/lib/skill-query";
import { rpcClient } from "@/client/rpc/client";
import {
  addSkillsAsk,
  mayOfferSkill,
  type SkillOffer as Offer,
} from "@/shared/skill-sources";
import { CubeIcon } from "@phosphor-icons/react/Cube";
import { skipToken, useQuery } from "@tanstack/react-query";
import { atom, useAtom } from "jotai";
import { type ReactNode, useContext } from "react";

import { WindowContext } from "./context";
import { PAGE_STRIP } from "./page-strip";

/**
 * An offer less the skills the workspace already has, by name, so a skill
 * already added is never offered again: nothing once every skill it names
 * is there, and `undefined` while the workspace's skills load.
 */
export function useOfferToShow(
  offer: Offer | null | undefined,
): Offer | null | undefined {
  const { data: installed } = useQuery(
    rpcClient.workspace.skill.list.queryOptions({
      enabled: offer?.skills !== undefined,
      staleTime: SKILL_LIST_STALE_TIME_MS,
    }),
  );
  if (offer == null || offer.skills === undefined) {
    return offer;
  }
  if (installed === undefined) {
    return undefined;
  }
  const have = new Set(
    installed.flatMap((skill) => [
      skill.id.toLowerCase(),
      skill.name.toLowerCase(),
    ]),
  );
  const skills = offer.skills.filter(
    (skill) => !have.has(skill.name.toLowerCase()),
  );
  return skills.length === 0 ? null : { ...offer, skills };
}

/**
 * Starts adding an offer's skills: the words that add them go to a new chat
 * beside the tab `from`, to read and send, as every other ask from a page
 * does.
 */
export function useAddSkills(
  from: string | undefined,
): ((offer: Offer) => void) | undefined {
  const appWindow = useContext(WindowContext);
  if (!appWindow) {
    return undefined;
  }
  return (offer) => {
    appWindow.ask(addSkillsAsk(offer, offer.skills), { from });
  };
}

/** Each tab's page whose skill strip Not now put away, by tab. */
const skillStripsHiddenAtom = atom<ReadonlyMap<string, string>>(new Map());

/**
 * The strip over a page that is a skill or holds some: a SKILL.md, a
 * folder or repository of skills, a skill directory's page, or a page whose
 * install command or link names one. It takes the strip's place from the app offer (`children`),
 * which shows only once the page offers no skill; on an address that may
 * name one, the app offer waits until the main process has looked. Asked
 * again on every page, since a site's pages hold different skills.
 */
export function SkillOffer({
  children,
  tabId,
  url,
}: {
  children: ReactNode;
  tabId: string;
  url: string | undefined;
}) {
  const isWeb = url !== undefined && /^https?:\/\//.test(url);
  const asked = useQuery(
    rpcClient.skillOffers.at.queryOptions({
      input: isWeb ? { url } : skipToken,
      refetchOnWindowFocus: false,
      retry: false,
      staleTime: Infinity,
    }),
  );
  const offer = useOfferToShow(asked.data);
  const [hidden, setHidden] = useAtom(skillStripsHiddenAtom);
  const add = useAddSkills(tabId);
  if (!isWeb) {
    return children;
  }
  if (asked.isPending || (asked.data != null && offer === undefined)) {
    return mayOfferSkill(url) ? null : children;
  }
  if (offer == null || add === undefined) {
    return children;
  }
  if (hidden.get(tabId) === url) {
    return null;
  }
  const hide = () => {
    setHidden((current) => new Map(current).set(tabId, url));
  };
  return (
    <SkillStrip
      offer={offer}
      onAdd={() => {
        add(offer);
        hide();
      }}
      onHide={hide}
    />
  );
}

function SkillStrip({
  offer,
  onAdd,
  onHide,
}: {
  offer: Offer;
  onAdd: () => void;
  onHide: () => void;
}) {
  const skills = offer.skills ?? [];
  const [only] = skills;
  const isOne = only !== undefined && skills.length === 1;
  return (
    <div className={PAGE_STRIP}>
      <CubeIcon className="size-4 shrink-0 text-foreground/70" />
      <span className="min-w-0 flex-1 truncate">
        {isOne
          ? `Add the “${only.name}” skill`
          : skills.length > 1
            ? `${skills.length} skills in ${offer.from}`
            : `Skills from ${offer.from}`}
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          className="text-muted-foreground"
          onClick={onHide}
          size="xs"
          variant="ghost"
        >
          Not now
        </Button>
        <Button className="min-w-16" onClick={onAdd} size="xs" variant="brand">
          {isOne ? "Add skill" : "Add skills"}
        </Button>
      </div>
    </div>
  );
}
