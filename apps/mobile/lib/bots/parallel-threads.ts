/** The choices for a bot's parallel-thread cap, in the order a row cycles through; null is unlimited. */
export const PARALLEL_THREAD_CHOICES: readonly (number | null)[] = [null, 1, 2, 3, 4, 6, 8, 16];

/** The cap after this one; an unlisted saved cap goes back to unlimited. */
export function nextParallelThreads(current: number | null): number | null {
  const index = PARALLEL_THREAD_CHOICES.indexOf(current);
  return PARALLEL_THREAD_CHOICES[(index + 1) % PARALLEL_THREAD_CHOICES.length] ?? null;
}
