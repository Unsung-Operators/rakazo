import { expect, it } from "vitest";
import { nextParallelThreads, PARALLEL_THREAD_CHOICES } from "./parallel-threads";

it("cycles unlimited, then each cap, then back to unlimited", () => {
  let value: number | null = null;
  const seen: (number | null)[] = [];
  for (let i = 0; i < PARALLEL_THREAD_CHOICES.length; i++) {
    value = nextParallelThreads(value);
    seen.push(value);
  }
  expect(seen).toEqual([1, 2, 3, 4, 6, 8, 16, null]);
});

it("sends an unlisted saved cap back to unlimited", () => {
  expect(nextParallelThreads(5)).toBeNull();
});
