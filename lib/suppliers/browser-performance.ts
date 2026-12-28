import type { BrowserContext } from "playwright";
import type { LookupPhaseName, LookupPhaseTiming } from "./types";

export const DETAIL_PAGE_CONCURRENCY = 3;

export async function measurePhase<T>(
  phases: LookupPhaseTiming[],
  name: LookupPhaseName,
  task: () => Promise<T>,
  itemCount?: number,
): Promise<T> {
  const startedAt = performance.now();
  try {
    return await task();
  } finally {
    phases.push({
      name,
      durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
      ...(itemCount === undefined ? {} : { itemCount }),
    });
  }
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await task(items[index], index);
    }
  }

  const workerCount = Math.min(Math.max(1, Math.floor(concurrency)), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

export async function installLeanResourceRouting(
  context: BrowserContext,
  options: { blockImages: boolean },
): Promise<void> {
  const blockedTypes = new Set(["font", "media", ...(options.blockImages ? ["image"] : [])]);
  await context.route("**/*", async (route) => {
    if (blockedTypes.has(route.request().resourceType())) {
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
}
