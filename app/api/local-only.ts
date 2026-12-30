import { isVercel } from "@/lib/app-mode";

type Handler = (request: Request) => Promise<Response>;

// Keep the literal build check with the imports so Turbopack drops the local
// dependency graph from hosted function traces. Also check the runtime below.
export const localApi = process.env.NEXT_PUBLIC_APP_MODE === "pilot" ? null : {
  auth: () => import("./auth-sessions/local"),
  search: () => import("./search/local"),
  batch: () => import("./batch-search/local"),
};

export function localOnly<K extends string>(load: (() => Promise<Record<K, Handler>>) | undefined, method: K) {
  return async (request: Request) => {
    if (!load || isVercel()) {
      return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    const routes = await load();
    return routes[method](request);
  };
}
