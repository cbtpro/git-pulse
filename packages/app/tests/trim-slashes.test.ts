import { expect, it } from "vitest";
import { trimSlashes } from "../src/utils/trimSlashes";
it("removes only boundary slashes and preserves internal repository paths", () => {
  expect(trimSlashes("///src//components///")).toBe("src//components");
  expect(trimSlashes("////")).toBe("");
  expect(trimSlashes("")).toBe("");
  expect(trimSlashes("folder/file name.ts")).toBe("folder/file name.ts");
});
it("handles a long non-terminal slash run without a backtracking regex", () => {
  const input = "prefix" + "/".repeat(100_000) + "suffix";
  expect(trimSlashes(input)).toBe(input);
});
