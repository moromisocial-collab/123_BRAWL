import { expect, test } from "vitest";
import { PACKAGE_NAME } from "../src/index";

test("core を読み込める", () => {
  expect(PACKAGE_NAME).toBe("@brawl/core");
});
