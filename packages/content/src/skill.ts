import type { SkillDef } from "@brawl/core";

export type SkillInput = Pick<SkillDef, "id" | "power" | "minRange" | "maxRange" | "trajectory"> &
  Partial<SkillDef>;

/** よく使う値を既定にして、技を短く書く */
export function skill(input: SkillInput): SkillDef {
  return {
    heightReach: 1,
    area: "single",
    timing: "attack",
    needsCharge: false,
    cooldown: 0,
    effects: [],
    ...input,
  };
}
