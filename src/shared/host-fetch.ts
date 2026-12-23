// Which fetches from a host page belong to the host. A page written for
// the server asks for "/api/..." and expects its own origin to answer; in
// the app that origin is the shell's page (file:// on desktop, the
// Capacitor origin on Android), so the call is redirected to the host. A
// Request object always carries an absolute URL, resolved against the page
// when it was made, so the page's own origin is recognised as well.

// What every request to the host carries: the session, that it is the app
// asking, and the language the reader chose. On the website that choice rides
// in a cookie; the app sends none, so a host's refusals came back in the
// device's language under menus in another. A page that names a language of
// its own keeps it, and "auto" leaves the device's word (accept-language).
export function hostHeaders(own: ConstructorParameters<typeof Headers>[0], token: string, locale: string): Headers {
  const headers = new Headers(own);
  headers.set("authorization", `Bearer ${token}`);
  headers.set("x-odm-client", "shell");
  if (locale !== "auto" && !headers.has("x-odm-locale")) headers.set("x-odm-locale", locale);
  return headers;
}

// The host path (pathname plus query) for a URL the page meant as its own,
// or null for an address somewhere else.
export function hostRelativePath(url: string, baseURI: string): string | null {
  if (url.startsWith("/")) return url.startsWith("//") ? null : url;
  let target: URL;
  let base: URL;
  try {
    base = new URL(baseURI);
    target = new URL(url, base);
  } catch {
    return null;
  }
  // A file the page built itself (a PDF, an export) is a blob: address,
  // whose origin is the page's own; it lives in the page, never on the
  // host, and sending it there broke every such download on Android.
  if (target.protocol === "blob:") return null;
  if (target.protocol === "file:") {
    if (base.protocol !== "file:") return null;
  } else if (target.origin !== base.origin || target.origin === "null") {
    return null;
  }
  return `${target.pathname}${target.search}`;
}
