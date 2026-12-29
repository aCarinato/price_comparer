import assert from "node:assert/strict";

// The first intercepted navigation of a new tab can precede its Playwright
// frame. Observe tab creation separately and track all navigations of existing
// pages, where the frame is already available.
export function observeSupplierTabs(context, origin) {
  const opened = new Set();
  const used = new Set();
  function observe(page) {
    page.on("request", request => {
      if (request.isNavigationRequest() && new URL(request.url()).origin === origin) used.add(page);
    });
  }
  for (const page of context.pages()) observe(page);
  context.on("page", page => {
    opened.add(page);
    observe(page);
  });
  return {
    reset() {
      opened.clear();
      used.clear();
    },
    verify(visitCount) {
      assert.equal(opened.size, visitCount ? 1 : 0, "exactly one new tab per authorized lookup");
      for (const page of used) assert.ok(opened.has(page), "only the newly created tab may navigate to the supplier");
    },
  };
}
