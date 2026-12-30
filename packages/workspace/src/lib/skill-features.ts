import { type PreferenceReads } from "./settings/preference-reads";

/**
 * Skills offered to the agent only while one of the app's Developer flags is
 * on, by skill name: the one place a skill is tied to a flag. The catalog
 * and `load_skill` leave such a skill out while its flag is off, so a
 * session started then never hears of it; one started after the flag goes
 * on lists it.
 */
export const SKILL_FEATURES: ReadonlyMap<string, SkillFeature> = new Map([
  ["guide-page", "guides"],
]);

/** A Developer flag a skill is tied to, as the host names it (`isFeatureOn`). */
export type SkillFeature = "guides";

/** The skills the agent is offered: all but those tied to a flag that is off, or to any flag where no host says. */
export function offeredSkills<Skill extends { name: string }>(
  { isFeatureOn }: Pick<PreferenceReads, "isFeatureOn">,
  skills: readonly Skill[],
): Skill[] {
  return skills.filter((skill) => {
    const feature = SKILL_FEATURES.get(skill.name);
    return feature === undefined || isFeatureOn?.(feature) === true;
  });
}
