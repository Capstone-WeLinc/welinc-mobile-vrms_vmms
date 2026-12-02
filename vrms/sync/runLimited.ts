// VRMS spec 0035 child 0001, AC-1: a small bounded parallel runner (detail prefetch, 4 at a time)

/** Runs `task` over `items`, at most `parallel` at a time; a failed item never stops the rest. */
export async function runLimited<T>(
  items: readonly T[],
  parallel: number,
  task: (item: T) => Promise<void>,
): Promise<{ done: number; failed: number }> {
  let next = 0;
  let done = 0;
  let failed = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      try {
        await task(item);
        done += 1;
      } catch {
        failed += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, items.length) }, worker));
  return { done, failed };
}
