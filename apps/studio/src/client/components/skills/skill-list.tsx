import { FuzzyHighlight } from "@/client/components/fuzzy-highlight";
import { ShowInFolderIcon } from "@/client/components/icons/reveal-in-folder";
import { RevealPath } from "@/client/components/reveal-path";
import {
  SettingsCard,
  SettingsSearch,
  SettingsSection,
} from "@/client/components/settings/settings-layout";
import { Button } from "@/client/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/client/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { NoSearchResults } from "@/client/components/window/search-field";
import { joinHostPath } from "@/client/components/window/host-path";
import { useWorkspaceFolder } from "@/client/lib/output-folder";
import { displayPath } from "@/client/lib/path-utils";
import { matchSkills, type SkillMatch } from "@/client/lib/skill-search";
import {
  isProvidedSource,
  skillPickRank,
  skillSourceLabel,
} from "@/client/lib/skill-source";
import { SKILL_NAME_MATCH_CLASS_NAME } from "@/client/lib/skill-tokens";
import { showInFolder, showInFolderLabel } from "@/client/lib/show-in-files";
import { cn } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { SKILLS_FOLDER_NAME } from "@instrument-org/workspace/client";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { FolderOpenIcon } from "@phosphor-icons/react/FolderOpen";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useDeferredValue, useState } from "react";

type Skill = RPCOutput["workspace"]["skill"]["list"][number];

/**
 * Every skill a task can load, searchable: the person's own first, under the
 * workspace's Skills folder, then each other agent's with the folders it
 * keeps them in, then the ones the app ships as one row that opens to list
 * them (a search lists the ones it finds). A row of a skill the app doesn't
 * ship opens its folder through `onOpen`, `menu` sits at its end, and
 * `onContextMenu` answers a right click on it. `empty` stands in for the
 * person's own rows while they have none, counting no other agent's and no
 * built-in. `notices` are the page's sections about skills that can't be
 * used yet, which go under the search and give way to its results.
 */
export function SkillList({
  empty,
  menu,
  notices,
  onContextMenu,
  onOpen,
}: {
  empty: ReactNode;
  menu: (skill: Skill) => ReactNode;
  notices?: ReactNode;
  onContextMenu?: (skill: Skill, event: React.MouseEvent) => void;
  onOpen: (skill: Skill) => void;
}) {
  const { data: skills = [], isLoading } = useQuery(
    rpcClient.workspace.skill.list.queryOptions(),
  );
  const workspaceFolder = useWorkspaceFolder();
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const isSearching = deferredQuery.trim() !== "";
  const matches = matchSkills(skills, deferredQuery, {
    scope: "name-and-description",
  });
  const matchBySkill = new Map(matches.map((match) => [match.skill, match]));
  const groups = groupSkills(matches.map((match) => match.skill));
  const skillsFolder =
    workspaceFolder === undefined
      ? undefined
      : joinHostPath(workspaceFolder, SKILLS_FOLDER_NAME);

  const rows = (group: SkillGroup) => (
    <ul className="divide-y divide-foreground/6">
      {group.skills.map((skill) => (
        <li className="min-w-0" key={skill.id}>
          <SkillRow
            menu={menu(skill)}
            onContextMenu={onContextMenu}
            onOpen={onOpen}
            ranges={matchBySkill.get(skill)}
            skill={skill}
          />
        </li>
      ))}
    </ul>
  );
  const ownGroup = groups.find((group) => group.source === "workspace");
  const builtIn = groups.find((group) => isProvidedSource(group.source));
  // Searching shows only the groups with a match, built-ins among them;
  // otherwise the person's own group stays, with `empty` while it has none,
  // and the built-ins are the one row at the foot.
  const otherGroups = groups.filter(
    (group) =>
      group.source !== "workspace" &&
      (isSearching || !isProvidedSource(group.source)),
  );

  return (
    // 24px from the search to the list, where its sections stand 36px apart.
    <div className="-mt-1 flex flex-col gap-6">
      <SettingsSearch
        onChange={setQuery}
        placeholder="Search skills"
        value={query}
      />
      {/* Skills that can't load aren't in the list, so a search for one
        still shows why it isn't there. */}
      <div className="flex flex-col gap-9">
        {notices}
        {isLoading ? (
          <p className="text-sm text-muted-foreground">
            Finding installed skills…
          </p>
        ) : isSearching && groups.length === 0 ? (
          <NoSearchResults
            className="py-6"
            onClear={() => {
              setQuery("");
            }}
            words={deferredQuery}
          />
        ) : (
          <>
            {isSearching && !ownGroup ? null : (
              <SettingsSection
                actions={
                  skillsFolder !== undefined && ownGroup && !isSearching ? (
                    <Button
                      className="-mr-2"
                      onClick={() => {
                        void showInFolder(skillsFolder, { kind: "folder" });
                      }}
                      size="xs"
                      variant="ghost-muted"
                    >
                      <ShowInFolderIcon kind="folder" />
                      {showInFolderLabel()}
                    </Button>
                  ) : null
                }
                count={ownGroup?.skills.length}
                title="Your skills"
              >
                {ownGroup ? (
                  <SettingsCard>{rows(ownGroup)}</SettingsCard>
                ) : (
                  empty
                )}
              </SettingsSection>
            )}
            {otherGroups.map((group) => (
              <SettingsSection
                actions={
                  isProvidedSource(group.source) ? null : (
                    <SkillFolders dirs={group.dirs} />
                  )
                }
                count={group.skills.length}
                key={group.key}
                title={groupLabel(group.source)}
              >
                <SettingsCard>{rows(group)}</SettingsCard>
              </SettingsSection>
            ))}
            {!isSearching && builtIn ? (
              <BuiltInSkills count={builtIn.skills.length}>
                {rows(builtIn)}
              </BuiltInSkills>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Where another agent keeps its skills, across from its name: the folder
 * itself when there is one, which a click shows, and a count that opens the
 * list when there are several.
 */
function SkillFolders({ dirs }: { dirs: string[] }) {
  const [only] = dirs;
  if (only !== undefined && dirs.length === 1) {
    return <RevealPath className="max-w-72 min-w-0 gap-1.5" path={only} />;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button className="-mr-2" size="xs" variant="ghost-muted">
          <FolderOpenIcon />
          {`${dirs.length} folders`}
          <CaretDownIcon className="size-2.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {dirs.map((dir) => (
          <DropdownMenuItem
            key={dir}
            onSelect={() => {
              void showInFolder(dir, { kind: "folder" });
            }}
          >
            {displayPath(dir)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The skills the app ships, as one row that opens to list them: there are
 * many, none can be changed, and a search finds them either way.
 */
function BuiltInSkills({
  children,
  count,
}: {
  children: ReactNode;
  count: number;
}) {
  return (
    <SettingsCard>
      <Collapsible className="group/built-in">
        <CollapsibleTrigger className="flex h-12 w-full items-center gap-1.5 px-4 text-left text-sm hover:bg-foreground/3">
          <span className="font-medium">{`Built into ${APP_NAME}`}</span>
          <span className="text-muted-foreground tabular-nums">{count}</span>
          <CaretRightIcon className="ml-auto size-3.5 text-muted-foreground transition-transform group-data-[state=open]/built-in:rotate-90" />
        </CollapsibleTrigger>
        <CollapsibleContent className="border-t border-foreground/6">
          {children}
        </CollapsibleContent>
      </Collapsible>
    </SettingsCard>
  );
}

/** A group's heading: the person's own, the app's, or the other agent's name. */
function groupLabel(source: Skill["source"]) {
  if (source === "workspace") {
    return "Your skills";
  }
  return isProvidedSource(source)
    ? `Built into ${APP_NAME}`
    : skillSourceLabel(source);
}

type SkillGroup = ReturnType<typeof groupSkills>[number];

function groupSkills(skills: Skill[]) {
  const groups = new Map<
    string,
    { dirs: Set<string>; skills: Skill[]; source: Skill["source"] }
  >();

  for (const skill of skills) {
    const dir = parentDir(skill.path);
    // Skills group under their source's name, not their folder, so one vendor's
    // skills read as a single section however many folders they span.
    const key = skillSourceLabel(skill.source);
    const group = groups.get(key);
    if (group) {
      group.dirs.add(dir);
      group.skills.push(skill);
      continue;
    }
    groups.set(key, {
      dirs: new Set([dir]),
      skills: [skill],
      source: skill.source,
    });
  }

  return [...groups.entries()]
    .map(([key, group]) => ({
      dirs: [...group.dirs].sort(),
      key,
      skills: group.skills.sort((a, b) => a.name.localeCompare(b.name)),
      source: group.source,
    }))
    .sort(
      (a, b) =>
        skillPickRank(a.source) - skillPickRank(b.source) ||
        a.key.localeCompare(b.key),
    );
}

// Skill paths come from the OS, so the separator is a backslash on Windows.
// Missing it leaves every skill's own folder looking like a separate place the
// source keeps its skills in.
function parentDir(path: string) {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index > 0 ? path.slice(0, index) : path;
}

/**
 * One skill: its title, the `/slash` form it is invoked by beside it (which
 * is the title too when the two match), and what it is. The row opens the
 * skill's folder unless the app ships the skill, and `menu` shows at its end
 * under the pointer.
 *
 * Two lines rather than columns, because the pane this stands in is narrow:
 * a name column wide enough for the longest name left the description no
 * room at all.
 */
function SkillRow({
  menu,
  onContextMenu,
  onOpen,
  ranges,
  skill,
}: {
  menu: ReactNode;
  onContextMenu: ((skill: Skill, event: React.MouseEvent) => void) | undefined;
  onOpen: (skill: Skill) => void;
  ranges: SkillMatch<Skill> | undefined;
  skill: Skill;
}) {
  // A skill the app ships lives deep in its own files, where there is
  // nothing for a person to read or change, so its row opens nothing.
  const opens = !isProvidedSource(skill.source);
  const rowClassName = cn(
    "block min-w-0 flex-1 py-2.5 pl-4 text-left",
    menu ? "pr-1" : "pr-4",
  );
  const name = (
    <FuzzyHighlight
      matchClassName={SKILL_NAME_MATCH_CLASS_NAME}
      ranges={ranges?.nameRanges ?? null}
      text={skill.name}
    />
  );
  const content = (
    <>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        {skill.title === skill.name ? (
          <span className="truncate text-sm leading-5 font-medium">
            {skill.userInvocable ? "/" : null}
            {name}
          </span>
        ) : (
          <>
            <span className="truncate text-sm leading-5 font-medium @max-sm/app-content:whitespace-normal">
              {skill.title}
            </span>
            {skill.userInvocable ? (
              <span className="truncate text-xs text-muted-foreground">
                /{name}
              </span>
            ) : null}
          </>
        )}
      </span>
      <span className="mt-0.5 block truncate text-[13px] leading-[18px] text-muted-foreground @max-sm/app-content:line-clamp-2 @max-sm/app-content:whitespace-normal">
        <FuzzyHighlight
          ranges={ranges?.descriptionRanges ?? null}
          text={skill.description}
        />
      </span>
    </>
  );
  return (
    <div
      className={cn(
        "group/skill-row flex items-center",
        opens && "hover:bg-foreground/3",
      )}
      onContextMenu={
        onContextMenu &&
        ((event) => {
          onContextMenu(skill, event);
        })
      }
    >
      {opens ? (
        <button
          className={rowClassName}
          onClick={() => {
            onOpen(skill);
          }}
          title={showInFolderLabel()}
          type="button"
        >
          {content}
        </button>
      ) : (
        <div className={rowClassName}>{content}</div>
      )}
      {/* Shown under the pointer and while the keyboard or its menu is in it. */}
      {menu ? (
        <span className="shrink-0 pr-2 opacity-0 group-focus-within/skill-row:opacity-100 group-hover/skill-row:opacity-100 has-data-[state=open]:opacity-100">
          {menu}
        </span>
      ) : null}
    </div>
  );
}
