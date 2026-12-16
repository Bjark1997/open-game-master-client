// The addresses a page paints through inline CSS, swapped for ones the app can
// load. A path behind the host's login takes a moment: it is fetched with the
// player's token and shown as an object URL. Until then the property holds one
// transparent pixel, because the path itself would be asked of the app's own
// origin, which does not carry it. A path set while no host is connected (a
// player's own theme, laid from this device as the app starts) is remembered
// and fetched once one is.
// Apart from runtime.ts so the order of things can be tested without a page.
import { rewriteCssUrls, rootRelativeCssUrls } from "./css-urls.js";

// What stands in for a protected picture while it is fetched.
export const BLANK_IMAGE = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

export interface StyledElement {
  style: { getPropertyValue(property: string): string; setProperty(property: string, value: string): void };
}

export interface CssUrlRoads<E> {
  // The address to use at once (the app's own copy, a public path), or null.
  direct(path: string): string | null;
  // The picture fetched with the token ("" when it could not be), or null
  // while no host is connected.
  fetched(path: string): Promise<string> | null;
  // Told of every object URL an element was given.
  hold(element: E, url: string): void;
}

interface Drawn {
  // The value with every path still waited for, and as the element shows it.
  source: string;
  shown: string;
  stranded: boolean;
}

export function createCssUrlSwap<E extends StyledElement & object>(roads: CssUrlRoads<E>): (element: E, property: string) => void {
  const elements = new WeakMap<E, Map<string, Drawn>>();

  function show(element: E, property: string, drawn: Drawn): void {
    drawn.shown = rewriteCssUrls(drawn.source, () => BLANK_IMAGE);
    if (element.style.getPropertyValue(property) !== drawn.shown) element.style.setProperty(property, drawn.shown);
    // As the browser writes it back, so the next look knows it for our own.
    drawn.shown = element.style.getPropertyValue(property);
  }

  return (element, property) => {
    const value = element.style.getPropertyValue(property);
    if (!value) return;
    const properties = elements.get(element) ?? new Map<string, Drawn>();
    elements.set(element, properties);
    const last = properties.get(property);
    const own = last?.shown === value;
    // Our own rewrite comes back through the observer; nothing to do twice.
    if (own && !last.stranded) return;
    const source = own ? last.source : value;
    if (!rootRelativeCssUrls(source).length) return;

    const waiting = new Map<string, Promise<string>>();
    const drawn: Drawn = { source: "", shown: "", stranded: false };
    drawn.source = rewriteCssUrls(source, (path) => {
      const direct = roads.direct(path);
      if (direct) return direct;
      const fetched = waiting.get(path) ?? roads.fetched(path);
      if (fetched) waiting.set(path, fetched);
      else drawn.stranded = true;
      return null;
    });
    properties.set(property, drawn);
    show(element, property, drawn);

    for (const [path, fetched] of waiting) {
      void fetched.then((url) => {
        // The page may have painted something else meanwhile.
        if (!url || properties.get(property) !== drawn || element.style.getPropertyValue(property) !== drawn.shown) return;
        roads.hold(element, url);
        drawn.source = rewriteCssUrls(drawn.source, (waited) => (waited === path ? url : null));
        show(element, property, drawn);
      });
    }
  };
}
