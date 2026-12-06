import { Button } from "@/client/components/ui/button";
import { Checkbox } from "@/client/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { SKILL_LIST_STALE_TIME_MS } from "@/client/lib/skill-query";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import {
  addSkillsAsk,
  mayOfferSkill,
  type OfferedSkill,
} from "@/shared/skill-sources";
import { CubeIcon } from "@phosphor-icons/react/Cube";
import { skipToken, useQuery } from "@tanstack/react-query";
import { atom, useAtom } from "jotai";
import { type ReactNode, useContext, useState } from "react";

import { WindowContext } from "./context";
import { PAGE_STRIP } from "./page-strip";

type SkillOffer = NonNullable<RPCOutput["skillOffers"]["at"]>;

/**
 * The skills of an offer the workspace doesn't have yet, by name: a skill
 * already added is never offered again.
 */
export function useSkillsToOffer(
  offer: SkillOffer | null | undefined,
): OfferedSkill[] | undefined {
  const { data: installed } = useQuery(
    rpcClient.workspace.skill.list.queryOptions({
      enabled: offer != null,
      staleTime: SKILL_LIST_STALE_TIME_MS,
    }),
  );
  if (offer == null || installed === undefined) {
    return undefined;
  }
  const have = new Set(
    installed.flatMap((skill) => [
      skill.id.toLowerCase(),
      skill.name.toLowerCase(),
    ]),
  );
  return offer.skills.filter((skill) => !have.has(skill.name.toLowerCase()));
}

/**
 * Starts adding skills: the words that add them go to a new chat beside the
 * tab `from`, to read and send, as every other ask from a page does.
 */
export function useAddSkills(
  from: string | undefined,
): ((skills: OfferedSkill[]) => void) | undefined {
  const appWindow = useContext(WindowContext);
  if (!appWindow) {
    return undefined;
  }
  return (skills) => {
    if (skills.length > 0) {
      appWindow.ask(addSkillsAsk(skills), { from });
    }
  };
}

/** Each tab's page whose skill strip Not now put away, by tab. */
const skillStripsHiddenAtom = atom<ReadonlyMap<string, string>>(new Map());

/**
 * The strip over a page that is a skill or holds some: a SKILL.md, a
 * folder or repository of skills, a skill directory's page, or a page whose
 * install command or link names one, each confirmed by reading its
 * SKILL.md. It takes the strip's place from the app offer (`children`),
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
  const skills = useSkillsToOffer(asked.data);
  const [hidden, setHidden] = useAtom(skillStripsHiddenAtom);
  const add = useAddSkills(tabId);
  if (!isWeb) {
    return children;
  }
  if (asked.isPending || (asked.data != null && skills === undefined)) {
    return mayOfferSkill(url) ? null : children;
  }
  if (
    asked.data == null ||
    skills === undefined ||
    skills.length === 0 ||
    add === undefined
  ) {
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
      from={asked.data.from}
      onAdd={(chosen) => {
        add(chosen);
        hide();
      }}
      onHide={hide}
      skills={skills}
    />
  );
}

function SkillStrip({
  from,
  onAdd,
  onHide,
  skills,
}: {
  from: string;
  onAdd: (skills: OfferedSkill[]) => void;
  onHide: () => void;
  skills: OfferedSkill[];
}) {
  const [only] = skills;
  const [isChoosing, setChoosing] = useState(false);
  return (
    <div className={PAGE_STRIP}>
      <CubeIcon className="size-4 shrink-0 text-foreground/70" />
      {only !== undefined && skills.length === 1 ? (
        <span className="min-w-0 flex-1 truncate">
          <span>{`Add the “${only.name}” skill`}</span>
          <span className="text-muted-foreground">{` · ${only.description}`}</span>
        </span>
      ) : (
        <span className="min-w-0 flex-1 truncate">
          {`${skills.length} skills in ${from}`}
        </span>
      )}
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          className="text-muted-foreground"
          onClick={onHide}
          size="xs"
          variant="ghost"
        >
          Not now
        </Button>
        {only !== undefined && skills.length === 1 ? (
          <Button
            className="min-w-16"
            onClick={() => {
              onAdd([only]);
            }}
            size="xs"
            variant="brand"
          >
            Add skill
          </Button>
        ) : (
          <Popover onOpenChange={setChoosing} open={isChoosing}>
            <PopoverTrigger asChild>
              <Button className="min-w-16" size="xs" variant="brand">
                Choose…
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-90 p-0" maxHeight="28rem">
              <SkillChooser
                onAdd={(chosen) => {
                  setChoosing(false);
                  onAdd(chosen);
                }}
                skills={skills}
              />
            </PopoverContent>
          </Popover>
        )}
      </div>
    </div>
  );
}

/**
 * The skills of an offer to tick, each with its description, and the press
 * that adds the ones ticked. Nothing starts ticked, so a long list adds only
 * what the person picks.
 */
export function SkillChooser({
  onAdd,
  skills,
}: {
  onAdd: (skills: OfferedSkill[]) => void;
  skills: OfferedSkill[];
}) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const picked = skills.filter((skill) => chosen.has(skill.source));
  return (
    <div className="flex max-h-[inherit] min-h-0 flex-col text-sm">
      <ul className="max-h-96 min-h-0 flex-1 scroll-fade-y overflow-y-auto p-1.5">
        {skills.map((skill) => (
          <li key={skill.source}>
            <label className="flex cursor-default items-start gap-3 rounded-md px-2.5 py-2 hover:bg-foreground/4">
              <Checkbox
                checked={chosen.has(skill.source)}
                className="mt-0.5"
                onCheckedChange={(checked) => {
                  setChosen((current) => {
                    const next = new Set(current);
                    if (checked === true) {
                      next.add(skill.source);
                    } else {
                      next.delete(skill.source);
                    }
                    return next;
                  });
                }}
              />
              <span className="min-w-0">
                <span className="block truncate font-medium">{skill.name}</span>
                <span className="line-clamp-2 text-xs text-muted-foreground">
                  {skill.description}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-end border-t border-border p-2">
        <Button
          disabled={picked.length === 0}
          onClick={() => {
            onAdd(picked);
          }}
          size="xs"
          variant="brand"
        >
          {picked.length === 0
            ? "Add skills"
            : picked.length === 1
              ? "Add 1 skill"
              : `Add ${picked.length} skills`}
        </Button>
      </div>
    </div>
  );
}
