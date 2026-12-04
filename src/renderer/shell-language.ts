// The shell opens before the game bundle. It can read the same saved
// preference for its first paint; all writes go through the game's locale
// writer, keeping the in-game Settings, catalog and request headers in sync.
export const APP_LANGUAGES = [
  ["auto", "Automatic"],
  ["en", "English"],
  ["fr", "Français"],
  ["es", "Español"],
  ["de", "Deutsch"],
] as const;
export type AppLanguageChoice = (typeof APP_LANGUAGES)[number][0];
type AppLanguage = Exclude<AppLanguageChoice, "auto">;

export function isAppLanguageChoice(value: unknown): value is AppLanguageChoice {
  return APP_LANGUAGES.some(([key]) => value === key);
}

export function readAppLanguageChoice(storage?: Pick<Storage, "getItem">): AppLanguageChoice {
  try {
    const value = (storage ?? window.localStorage).getItem("odm.locale");
    return isAppLanguageChoice(value) ? value : "auto";
  } catch {
    return "auto";
  }
}

// The shell does not yet have a full catalog. Cover the navigation and the
// first-run AI choices the quick switch is intended to make discoverable.
const labels: Record<string, readonly [de: string, fr: string, es: string]> = {
  "Language": ["Sprache", "Langue", "Idioma"],
  "Automatic": ["Automatisch", "Automatique", "Automático"],
  "Menu": ["Menü", "Menu", "Menú"],
  "Back home": ["Zur Startseite", "Retour à l’accueil", "Volver al inicio"],
  "Home": ["Startseite", "Accueil", "Inicio"],
  "Settings": ["Einstellungen", "Paramètres", "Ajustes"],
  "Close settings": ["Einstellungen schließen", "Fermer les paramètres", "Cerrar ajustes"],
  "User guide": ["Benutzerhandbuch", "Guide d’utilisation", "Guía de usuario"],
  "Close the guide": ["Handbuch schließen", "Fermer le guide", "Cerrar la guía"],
  "Quick start": ["Schnellstart", "Démarrage rapide", "Inicio rápido"],
  "New campaign": ["Neue Kampagne", "Nouvelle campagne", "Nueva campaña"],
  "Characters": ["Charaktere", "Personnages", "Personajes"],
  "Workshop": ["Werkstatt", "Atelier", "Taller"],
  "Rulebook": ["Regelbuch", "Livre de règles", "Manual de reglas"],
  "Join with a code": ["Mit Code beitreten", "Rejoindre avec un code", "Unirse con un código"],
  "Add a server": ["Server hinzufügen", "Ajouter un serveur", "Añadir un servidor"],
  "Your first tale": ["Deine erste Geschichte", "Votre première histoire", "Tu primera historia"],
  "Begin your world": ["Erschaffe deine Welt", "Créez votre monde", "Crea tu mundo"],
  "Start playing": ["Losspielen", "Commencer à jouer", "Empezar a jugar"],
  "Story AI": ["Erzähler-KI", "IA narrative", "IA narrativa"],
  "Story AI for this device's world": ["Erzähler-KI für die Welt auf diesem Gerät", "IA narrative pour le monde de cet appareil", "IA narrativa para el mundo de este dispositivo"],
  "No AI": ["Keine KI", "Sans IA", "Sin IA"],
  "Your OpenAI API key": ["Dein OpenAI-API-Schlüssel", "Votre clé API OpenAI", "Tu clave de API de OpenAI"],
  "An agent you already have": ["Einen vorhandenen Agenten nutzen", "Utiliser un agent déjà installé", "Usar un agente que ya tienes"],
  "Local AI on this machine": ["Lokale KI auf diesem Gerät", "IA locale sur cet appareil", "IA local en este dispositivo"],
  "Pick your storyteller": ["Wähle deinen Erzähler", "Choisissez votre narrateur", "Elige tu narrador"],
  "Could not change the app language.": ["Die App-Sprache konnte nicht geändert werden.", "Impossible de changer la langue de l’application.", "No se pudo cambiar el idioma de la aplicación."],
};

export function appLanguage(choice: AppLanguageChoice, tag: string): AppLanguage {
  if (choice !== "auto") return choice;
  const language = tag.split("-")[0]?.toLowerCase();
  return language === "fr" || language === "es" || language === "de" ? language : "en";
}

export function shellText(key: string, language = appLanguage(readAppLanguageChoice(), document.documentElement.lang)): string {
  const values = Object.hasOwn(labels, key) ? labels[key] : undefined;
  if (language === "en" || !values) return key;
  return values[language === "de" ? 0 : language === "fr" ? 1 : 2];
}

// Update only marked UI labels, not the whole wizard: an in-progress setup,
// player input, and input focus should survive a language change.
export function localizeShellText<T extends HTMLElement>(node: T, key: string): T {
  if (Object.hasOwn(labels, key)) {
    node.dataset.shellText = key;
    node.textContent = shellText(key);
  }
  return node;
}

export function localizeShellLabel<T extends HTMLElement>(node: T, key: string): T {
  if (Object.hasOwn(labels, key)) {
    node.dataset.shellLabel = key;
    const label = shellText(key);
    node.setAttribute("aria-label", label);
    node.title = label;
  }
  return node;
}

export function syncShellLanguage(root: ParentNode = document): void {
  for (const node of root.querySelectorAll<HTMLElement>("[data-shell-text]")) {
    localizeShellText(node, node.dataset.shellText ?? "");
  }
  for (const node of root.querySelectorAll<HTMLElement>("[data-shell-label]")) {
    localizeShellLabel(node, node.dataset.shellLabel ?? "");
  }
  const choice = readAppLanguageChoice();
  for (const select of root.querySelectorAll<HTMLSelectElement>(".app-language select")) {
    select.value = choice;
    const first = select.options[0];
    if (first) first.text = shellText("Automatic");
  }
  for (const badge of root.querySelectorAll<HTMLElement>(".app-language-code")) {
    badge.textContent = appLanguage(choice, document.documentElement.lang).toUpperCase();
  }
}
