// "next/navigation" for the game screens, backed by the GameRouter. The
// current router and route params are set by the game root before any
// page renders; hooks subscribe so a navigation re-renders the callers.
import { useSyncExternalStore } from "preact/compat";
import { GameRouter } from "../router.js";

// Some of the host's components stand on the app's own screens with no world
// open (the theme picker and Text size on Settings). They ask for the router
// too, if only for one link, and with none to give the whole panel failed to
// draw. This one answers them; the shell itself opens a link pressed there
// (settings.ts).
const outside = new GameRouter("/");

let current: GameRouter = outside;
let currentParams: Record<string, string> = {};

export function setNavigation(router: GameRouter, params: Record<string, string>): void {
  current = router;
  currentParams = params;
}

// The world was left: a panel drawn after it must not move a page nobody
// sees.
export function clearNavigation(router: GameRouter): void {
  if (current !== router) return;
  current = outside;
  currentParams = {};
}

function router(): GameRouter {
  return current;
}

function subscribe(listener: () => void): () => void {
  return router().subscribe(listener);
}

export function useRouter() {
  const active = router();
  return {
    push: (url: string) => active.push(url),
    replace: (url: string) => active.replace(url),
    back: () => {
      active.back();
    },
    forward: () => undefined,
    refresh: () => active.refresh(),
    prefetch: () => undefined,
  };
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, () => router().location.pathname);
}

// Stable per search string, so effects keyed on the object do not loop.
let cachedSearch = "";
let cachedParams = new URLSearchParams();

export function useSearchParams(): URLSearchParams {
  const search = useSyncExternalStore(subscribe, () => router().location.search);
  if (search !== cachedSearch) {
    cachedSearch = search;
    cachedParams = new URLSearchParams(search);
  }
  return cachedParams;
}

export function useParams<T extends Record<string, string> = Record<string, string>>(): T {
  return currentParams as T;
}

export function redirect(url: string): never {
  router().replace(url);
  throw new Error("redirect");
}

export function notFound(): never {
  router().replace("/");
  throw new Error("notFound");
}
