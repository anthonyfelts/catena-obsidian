import { expect, it } from "vitest";
import { ordered } from "../src/core/order";

it("puts the saved order first and ignores what it doesn't know", () => {
  expect(ordered(["a", "b", "c"], undefined)).toEqual(["a", "b", "c"]);
  expect(ordered(["a", "b", "c"], ["c", "zzz"])).toEqual(["c", "a", "b"]);
});
