import { PACKAGE_NAME as CORE } from "@brawl/core";
import { expect, test } from "vitest";
import { PACKAGE_NAME } from "../src/index";

test("content から core を読み込める", () => {
  expect(PACKAGE_NAME).toBe("@brawl/content");
  expect(CORE).toBe("@brawl/core");
});
