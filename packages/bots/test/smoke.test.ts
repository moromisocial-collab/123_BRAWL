import { PACKAGE_NAME as CORE } from "@brawl/core";
import { expect, test } from "vitest";
import { PACKAGE_NAME } from "../src/index";

test("bots から core を読み込める", () => {
  expect(PACKAGE_NAME).toBe("@brawl/bots");
  expect(CORE).toBe("@brawl/core");
});
