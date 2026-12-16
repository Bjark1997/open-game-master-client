// What the shell lays on <html> before the game screens load: the server's
// theme-mode.ts writes data-appearance and data-theme from the same two saved
// choices once the game bundle runs (about a second after start), and the
// home, the drawer and Settings read both. Laying them at boot keeps the
// first frame in the reader's theme instead of Arcane's night.

export interface BootTheme {
  appearance: string;
  theme: "dark" | "light";
}

// A personal choice saved by the Appearance picker (odm.appearance), else
// Arcane: outside a campaign "Follow campaign" means Arcane. Brightness is
// odm.theme, else the system's. An id themes.css has no palette for paints
// with the shell's Arcane fallbacks, so only its shape is checked here.
// A player's own theme (custom:<id>, server 0.47.0) is laid as the built-in
// theme it was copied from, which its look names (odm.appearance-look); its
// colours and pictures come with the game screens.
export function bootTheme(storedAppearance: string | null, storedTheme: string | null, prefersLight: boolean, storedLook: string | null = null): BootTheme {
  const named = storedAppearance?.startsWith("custom:") ? lookBase(storedLook) : storedAppearance;
  const appearance = named && /^[a-z][a-z0-9-]{0,31}$/.test(named) ? named : "arcane";
  const theme = storedTheme === "dark" || storedTheme === "light" ? storedTheme : prefersLight ? "light" : "dark";
  return { appearance, theme };
}

function lookBase(storedLook: string | null): string | null {
  try {
    const base = (JSON.parse(storedLook ?? "") as { base?: unknown } | null)?.base;
    return typeof base === "string" ? base : null;
  } catch {
    return null;
  }
}

// The reader's display choices (the server's Settings > Appearance: Text
// size, Motion, Reading font), laid at boot with the theme so the home,
// servers and Settings open at the reader's size and in their letters, and
// stay still from the first frame for a reader who picked Still. The game
// screens' applyTheme lays the same three once their bundle runs; these
// read the same saved values (theme-mode.ts and effects-mode.ts) and must
// come to the same answer.
export interface BootDisplay {
  // The root font size, "" for the browser's own.
  fontSize: string;
  scale: number;
  lettering: "book" | "plain";
  still: boolean;
}

const SCALE_MIN = 0.9;
const SCALE_MAX = 1.5;

export function bootDisplay(storedScale: string | null, storedLettering: string | null, storedMotion: string | null, deviceReduces: boolean): BootDisplay {
  const read = Number(storedScale);
  const scale = Number.isFinite(read) && read > 0 ? Math.round(Math.min(SCALE_MAX, Math.max(SCALE_MIN, read)) * 100) / 100 : 1;
  return {
    fontSize: scale === 1 ? "" : `${scale * 100}%`,
    scale,
    lettering: storedLettering === "plain" ? "plain" : "book",
    still: deviceReduces || storedMotion === "still",
  };
}
