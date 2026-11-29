import { PACKAGE_NAME as BOTS } from "@brawl/bots";
import { PACKAGE_NAME as CONTENT } from "@brawl/content";
import { PACKAGE_NAME as CORE } from "@brawl/core";
import { PACKAGE_NAME as ROOM } from "@brawl/room";
import { expect, test } from "vitest";

test("sim からすべてのパッケージを読み込める", () => {
  expect([CORE, CONTENT, BOTS, ROOM]).toEqual([
    "@brawl/core",
    "@brawl/content",
    "@brawl/bots",
    "@brawl/room",
  ]);
});
