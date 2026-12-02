/** キャラ、カード、プリセットのデータ */
import type { ContentDb } from "@brawl/core";
import { characters } from "./characters.ts";
import { mapObjects, maps } from "./maps.ts";
import { mobs, rewards } from "./outer.ts";
import { weapons } from "./weapons.ts";

export const PACKAGE_NAME = "@brawl/content";

export const content: ContentDb = { characters, weapons, maps, mapObjects, mobs, rewards };

export { characterOrder, characters, starterWeapons } from "./characters.ts";
export { standardConfig } from "./config.ts";
export {
  type CharacterText,
  charactersJa,
  floorsJa,
  mobsJa,
  namesJa,
  rewardJa,
  type SkillText,
  skillJa,
  stancesJa,
  type WeaponText,
  weaponsJa,
} from "./i18n/ja.ts";
export { mapObjects, maps, parseMap } from "./maps.ts";
export { mobs, rewards } from "./outer.ts";
export { validateContent } from "./validate.ts";
export { weaponOrder, weapons } from "./weapons.ts";
