import { Button } from "@/client/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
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
import { type ReactNode, useContext, useState } from "react";

import { WindowContext } from "./context";
import { PAGE_STRIP } from "./page-strip";

/** An offer as shown, with whether skills it names were left out as already added. */
type ShownOffer = Offer & { someAdded?: boolean };

/**
 * An offer less the skills the workspace already has, by name, so a skill
 * already added is never offered again: nothing once every skill it names
 * is there, and `undefined` while the workspace's skills load.
 */
export function useOfferToShow(
  offer: Offer | null | undefined,
): ShownOffer | null | undefined {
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
  if (skills.length === 0) {
    return null;
  }
  return skills.length < offer.skills.length
    ? { ...offer, skills, someAdded: true }
    : { ...offer, skills };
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
    appWindow.ask(addSkillsAsk(offer), { from });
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
      onAdd={(chosen) => {
        add(chosen);
        hide();
      }}
      onHide={hide}
    />
  );
}

/**
 * The skills an offer names, each with its Add, and Add all for every one,
 * each starting the chat that adds what it names.
 */
export function SkillList({
  offer,
  onAdd,
}: {
  offer: Offer;
  onAdd: (chosen: Offer) => void;
}) {
  const skills = offer.skills ?? [];
  return (
    <div className="flex min-h-0 flex-col">
      <ul className="max-h-96 min-h-0 scroll-fade-y overflow-y-auto px-1.5 pb-1.5">
        {skills.map((skill) => (
          <li
            className="flex items-center gap-3 rounded-md px-2.5 py-1.5"
            key={skill.source}
          >
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{skill.name}</p>
              {skill.description !== undefined && (
                <p className="line-clamp-2 text-xs text-muted-foreground">
                  {skill.description}
                </p>
              )}
            </div>
            <Button
              aria-label={`Add “${skill.name}”`}
              onClick={() => {
                onAdd({ ...offer, skills: [skill] });
              }}
              size="xs"
              variant="outline"
            >
              Add
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex justify-end border-t px-3 py-2">
        <Button
          onClick={() => {
            onAdd(offer);
          }}
          size="xs"
          variant="brand"
        >
          Add all
        </Button>
      </div>
    </div>
  );
}

function SkillStrip({
  offer,
  onAdd,
  onHide,
}: {
  offer: ShownOffer;
  onAdd: (chosen: Offer) => void;
  onHide: () => void;
}) {
  const skills = offer.skills ?? [];
  const [only] = skills;
  const isOne = only !== undefined && skills.length === 1;
  const [isListOpen, setListOpen] = useState(false);
  const addButton = (
    <Button
      className="min-w-16"
      onClick={
        skills.length > 1
          ? undefined
          : () => {
              onAdd(offer);
            }
      }
      size="xs"
      variant="brand"
    >
      {isOne ? "Add skill" : "Add skills"}
    </Button>
  );
  return (
    <div className={PAGE_STRIP}>
      <CubeIcon className="size-4 shrink-0 text-foreground/70" />
      <span className="min-w-0 flex-1 truncate">
        {isOne
          ? `Add the “${only.name}” skill`
          : skills.length > 1
            ? offer.someAdded === true
              ? `${skills.length} skills you don’t have in ${offer.from}`
              : `${skills.length} skills in ${offer.from}`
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
        {skills.length > 1 ? (
          <Popover onOpenChange={setListOpen} open={isListOpen}>
            <PopoverTrigger asChild>{addButton}</PopoverTrigger>
            <PopoverContent
              align="end"
              className="flex w-80 flex-col p-0 pt-1.5 text-sm"
              maxHeight="24rem"
            >
              <SkillList
                offer={offer}
                onAdd={(chosen) => {
                  setListOpen(false);
                  onAdd(chosen);
                }}
              />
            </PopoverContent>
          </Popover>
        ) : (
          addButton
        )}
      </div>
    </div>
  );
}
