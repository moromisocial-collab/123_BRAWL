/** ルールと型。純粋な TypeScript。外部依存なし */
export const PACKAGE_NAME = "@brawl/core";

export {
  availability,
  type CastContext,
  castContext,
  computeCells,
  hasEffect,
  needsTarget,
  SKILL_SLOTS,
  skillOptions,
  targetsFrom,
} from "./actions.ts";
export {
  add,
  cellAt,
  heightAt,
  inBounds,
  keyOf,
  manhattan,
  ORTHOGONAL,
  sameCell,
} from "./grid.ts";
export { scatterObjects } from "./mapgen.ts";
export {
  characterOf,
  fighters,
  findPath,
  getPlayer,
  legalMoves,
  type Mover,
  pathToward,
  type Reach,
  type ReachInput,
  reachCells,
  runSteps,
  solidKeys,
  zoneCells,
} from "./movement.ts";
export {
  boxDistance,
  createOuter,
  floorAt,
  floorDistance,
  floorIndex,
  noOuter,
  type OuterStep,
  outerClearsIn,
  outerSteps,
  sameFloor,
  standingFloors,
  throwInDamage,
} from "./outer.ts";
export { createRng, nextFloat, nextInt, type Rng, shuffled } from "./rng.ts";
export { createRound, type RoundSetup, resolveCycle } from "./round.ts";
export type * from "./types.ts";
export { eventsFor, playerView } from "./view.ts";
