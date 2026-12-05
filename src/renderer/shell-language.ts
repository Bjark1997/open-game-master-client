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
// Where the server's catalogs (src/lib/i18n there) carry the same English,
// these read as they do, so a word does not change on entering a world
// (tests/shell-language.test.mjs holds them together); the rest keep the
// catalogs' register: du, tu and tú.
export const SHELL_LABELS: Record<string, readonly [de: string, fr: string, es: string]> = {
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
  "Rulebook": ["Regelbuch", "Livre de règles", "Reglamento"],
  "Join with a code": ["Mit Code beitreten", "Rejoindre avec un code", "Unirse con un código"],
  "Add a server": ["Server hinzufügen", "Ajouter un serveur", "Añadir un servidor"],
  "Your first tale": ["Deine erste Geschichte", "Ton premier conte", "Tu primer relato"],
  "Begin your world": ["Erschaffe deine Welt", "Crée ton monde", "Crea tu mundo"],
  "Start playing": ["Losspielen", "Commencer à jouer", "Empezar a jugar"],
  "Story AI": ["Erzähler-KI", "IA de l’histoire", "IA de la historia"],
  "Story AI for this device's world": ["Erzähler-KI für die Welt auf diesem Gerät", "IA de l’histoire pour le monde de cet appareil", "IA de la historia para el mundo de este dispositivo"],
  "No AI": ["Keine KI", "Sans IA", "Sin IA"],
  "Your OpenAI API key": ["Dein OpenAI-API-Schlüssel", "Ta clé d’API OpenAI", "Tu clave de API de OpenAI"],
  "An agent you already have": ["Einen vorhandenen Agenten nutzen", "Utiliser un agent déjà installé", "Usar un agente que ya tienes"],
  "Local AI on this machine": ["Lokale KI auf diesem Rechner", "IA locale sur cette machine", "IA local en esta máquina"],
  "Pick your storyteller": ["Wähle deinen Erzähler", "Choisis ton narrateur", "Elige tu narrador"],
  "Could not change the app language.": ["Die App-Sprache konnte nicht geändert werden.", "Impossible de changer la langue de l’application.", "No se pudo cambiar el idioma de la aplicación."],
};

// German strings for the desktop shell’s entry and AI setup screens. Other
// shell languages continue to use their existing catalog and English fallback.
const GERMAN_SHELL_TEXT: Readonly<Record<string, string>> = {
  "No server needed. Your world lives on this computer, and friends can join from anywhere once you invite them.": "Du brauchst keinen eigenen Server. Deine Welt läuft auf diesem Computer. Mit einer Einladung können Freunde von überall beitreten.",
  "No server needed. Your world lives on this device, and friends can join from anywhere once you invite them.": "Du brauchst keinen eigenen Server. Deine Welt läuft auf diesem Gerät. Mit einer Einladung können Freunde von überall beitreten.",
  "This computer": "Dieser Computer",
  "This device": "Dieses Gerät",
  "Your world on this computer": "Deine Welt auf diesem Computer",
  "Your world on this device": "Deine Welt auf diesem Gerät",
  "Offline world ready.": "Deine lokale Welt ist bereit.",
  "The road is dark": "Das Abenteuer muss warten",
  "The offline world could not start.": "Die lokale Welt konnte nicht gestartet werden.",
  "Every campaign starts with an empty table.": "Jede Kampagne beginnt mit einem leeren Tisch.",
  "Create one and invite your friends, or join theirs with a room code below.": "Erstelle eine Kampagne und lade Freunde ein. Oder gib unten einen Raumcode ein, um ihnen beizutreten.",
  "A prepared one-evening adventure, heroes included": "Ein fertiges Abenteuer für einen Abend, mit spielbereiten Helden.",
  "Your own table: its world, its rules, your friends": "Dein eigener Spieltisch: deine Welt, deine Regeln, deine Freunde",
  "Sit at a friend's table with their invite": "Tritt mit einer Einladung dem Spieltisch eines Freundes bei.",
  "Forge a new world": "Erschaffe eine neue Welt",
  "Hide offline": "Offline-Spieltische ausblenden",
  "Your table": "Dein Spieltisch",
  "Your tables": "Deine Spieltische",
  "Refresh": "Aktualisieren",
  "No tables yet.": "Noch keine Spieltische.",
  "Join by sigil": "Mit Raumcode beitreten",
  "Join with a room code": "Mit Raumcode beitreten",
  "Room code": "Raumcode",
  "Join": "Beitreten",
  "Enter a friend's room code. An invite link or a server address works too.": "Gib den Raumcode, einen Einladungslink oder die Serveradresse ein.",
  "Where does your party gather?": "Wo trifft sich deine Gruppe?",
  "Room code, server address or invite link": "Raumcode, Serveradresse oder Einladungslink",
  "ABCD2345 or play.example.com": "ABCD2345 oder play.example.com",
  "Continue": "Weiter",
  "A room code from a friend, an invite link, or a QR link all work here.": "Hier kannst du einen Raumcode, einen Einladungslink oder den Link eines QR-Codes eingeben.",
  "Scan a QR code": "QR-Code scannen",
  "Your world has not begun": "Deine Welt ist noch nicht gestartet",
  "Your world is asleep": "Deine Welt ist nicht gestartet",
  "Waking your world": "Deine Welt wird gestartet",
  "Your world could not start": "Deine Welt konnte nicht gestartet werden",
  "Your world is awake": "Deine Welt läuft",
  "Your world is awake · server {version}": "Deine Welt läuft · Server {version}",
  "No world on this device · play on a server": "Keine lokale Welt verfügbar · spiele auf einem Server",
  "Looking for your tables...": "Deine Spieltische werden gesucht …",
  "Add a server or begin your world, and your tables gather here.": "Hier erscheinen deine Spieltische, sobald du einen Server hinzufügst oder deine Welt startest.",
  "Every remote host is offline right now. Turn off Hide offline to see them.": "Alle anderen Server sind gerade offline. Deaktiviere „Offline-Spieltische ausblenden“, um sie zu sehen.",
  "Check for updates": "Nach Updates suchen",
  "Privacy policy": "Datenschutzerklärung",
  "Terms of service": "Nutzungsbedingungen",
  "Ctrl+M brings you back here from any world.": "Mit Strg+M kommst du aus jeder Welt hierher zurück.",
  "Name your adventurer": "Wie heißt dein Abenteurer?",
  "The name friends see at the table. Letters, digits, _ and - only.": "Diesen Namen sehen deine Freunde am Spieltisch. Erlaubt sind nur Buchstaben, Ziffern, Unterstriche und Bindestriche.",
  "Your name": "Dein Name",
  "How the table will know you": "So nennt dich die Gruppe",
  "For every campaign in this world. Who runs each table (the AI, you, or a friend) is chosen when that campaign is made.": "Diese Einstellung gilt für die ganze Welt. Ob die KI, du oder ein Freund den Spieltisch leitet, legst du beim Erstellen der Kampagne fest.",
  "Your world plays with": "In dieser Welt eingerichtet",
  "A person runs every table; no AI tells the story.": "Alle Spieltische werden von Menschen geleitet. Die KI erzählt nicht.",
  "Painted placeholders until something can paint.": "Ohne Bilddienst werden Platzhalter angezeigt.",
  "Read aloud when a speech engine is found here.": "Die Geschichte wird vorgelesen, sobald ein Sprachdienst verfügbar ist.",
  "A person runs every table, and the app keeps the sheets, dice and maps.": "Ein Mensch leitet den Spieltisch. Die App verwaltet Charakterbögen, Würfel und Karten.",
  "One key tells the story, paints the pictures and can read it aloud, billed to it. No GPU needed.": "Mit einem API-Schlüssel kannst du erzählen, Bilder erzeugen und vorlesen lassen. Die Nutzung wird darüber abgerechnet. Du brauchst keine Grafikkarte.",
  "Claude Code, Codex, opencode, Grok Build, Pi or the Antigravity CLI tells the story on its own sign-in, with none of its own tools.": "Claude Code, Codex, opencode, Grok Build, Pi oder die Antigravity CLI erzählen über ihr eigenes Konto und ohne Zugriff auf ihre Werkzeuge.",
  "Free and private: a guided install sized to your hardware. Needs at least {min} GB of graphics memory.": "Kostenlos und lokal: Die App richtet ein Modell passend zu deiner Hardware ein. Du brauchst mindestens {min} GB Grafikspeicher.",
  "{model} is installed on this computer: free and private.": "{model} ist auf diesem Computer installiert. Es läuft lokal und kostenlos.",
  "Free and private: this computer runs {model}, a {size} GB download the app sets up for you.": "Kostenlos und lokal: Die App richtet {model} auf diesem Computer ein. Downloadgröße: {size} GB.",
  "fits this computer": "Für diesen Computer geeignet",
  "installed": "Installiert",
  "this computer": "dieser Computer",
  "{size} GB of unified memory": "{size} GB gemeinsamen Speicher",
  "{size} GB of graphics memory": "{size} GB Grafikspeicher",
  "Needs at least {min} GB of graphics memory, and {gpu} has {memory}. Your OpenAI key, an agent or a person tells the story here instead.": "Du brauchst mindestens {min} GB Grafikspeicher. Verfügbar: {memory} ({gpu}). Alternativ kannst du OpenAI, einen vorhandenen Agenten oder eine menschliche Spielleitung nutzen.",
  "Checking this world's speech-to-text...": "Spracheingabe wird geprüft …",
  "Speech to text": "Spracheingabe",
  "Install speech to text": "Spracheingabe installieren",
  "Try again": "Erneut versuchen",
  "Not installed. Speak summaries and notes instead of typing them: a {size} MB download, runs on this computer.": "Nicht installiert. Diktiere Zusammenfassungen und Notizen statt sie zu tippen. Der Download ist {size} MB groß und die Erkennung läuft lokal.",
  "Downloading Whisper: {progress}%.": "Whisper wird heruntergeladen: {progress} %.",
  "Installed. Dictation in your world writes down what you say, on this computer.": "Installiert. Die Spracheingabe wandelt deine Worte lokal in Text um.",
  "A Whisper service on this computer already writes down what you say.": "Ein Whisper-Dienst auf diesem Computer wandelt deine Worte bereits in Text um.",
  "Dictation goes to OpenAI on your key. Install this ({size} MB) to keep it free and on this computer.": "Die Spracheingabe läuft über deinen OpenAI-Schlüssel. Installiere dieses Modell ({size} MB), damit sie kostenlos und lokal läuft.",
  "The download failed: {error}.": "Der Download ist fehlgeschlagen: {error}.",
  "no reason given": "kein Grund angegeben",
  "Connect your OpenAI API key": "OpenAI-API-Schlüssel hinterlegen",
  "The key is stored by your local server and never shared with players.": "Dein lokaler Server speichert den Schlüssel. Andere Spieler sehen ihn nicht.",
  "API key": "API-Schlüssel",
  "Game Master model": "Modell für die Spielleitung",
  "Saved on this device. Blank keeps it.": "Auf diesem Gerät gespeichert. Lass das Feld leer, um den Schlüssel zu behalten.",
  "One of the models your key lists": "Eines der verfügbaren Modelle",
  "Utility model (cheaper, for summaries)": "Hilfsmodell (günstiger, etwa für Zusammenfassungen)",
  "Blank uses the Game Master model": "Leer lassen, um das Modell für die Spielleitung zu nutzen",
  "Enter the key to see the models it can use.": "Gib den Schlüssel ein, um die verfügbaren Modelle anzuzeigen.",
  "Listing the models your key can use…": "Verfügbare Modelle werden geladen …",
  "Your key's models could not be listed.": "Die verfügbaren Modelle konnten nicht geladen werden.",
  "Your key lists no models that can tell the story.": "Für diesen Schlüssel sind keine geeigneten Erzählmodelle verfügbar.",
  "Your key lists {count} models that can tell the story. Pick one, or type another it serves.": "Für diesen Schlüssel sind {count} Erzählmodelle verfügbar. Wähle eines aus oder gib ein anderes verfügbares Modell ein.",
  "Save and play": "Speichern und losspielen",
  "One key for this whole device: every campaign here uses it, new or old, for the story and for pictures.": "Dieser Schlüssel gilt auf dem gesamten Gerät. Neue und bestehende Kampagnen nutzen ihn für Erzählung und Bilder.",
  "Read the story aloud with OpenAI's voices too (suggested; billed per passage)": "Die Geschichte auch mit OpenAI-Stimmen vorlesen lassen (empfohlen; Abrechnung pro Textabschnitt)",
  "Optional tuning: helper model and speed": "Optional: Hilfsmodell und Geschwindigkeit einstellen",
  "Choose the Game Master model from the ones your key lists.": "Wähle eines der verfügbaren Modelle für die Spielleitung.",
  "Fast processing (premium price)": "Schnellere Verarbeitung (Aufpreis)",
  "Fast processing": "Schnellere Verarbeitung",
  "Fast processing for the Game Master (premium price)": "Schnellere Verarbeitung für die Spielleitung (Aufpreis)",
  "Fast processing for the utility model (premium price)": "Schnellere Verarbeitung für das Hilfsmodell (Aufpreis)",
  "Fast answers sooner for about twice the price per token (2x to 2.5x of a Codex or Claude plan's usage, paid from usage credits on Claude). It applies to every campaign this setting serves.": "Der Schnellmodus antwortet früher und kostet pro Token etwa doppelt so viel. Bei Codex oder Claude verbraucht er etwa das 2- bis 2,5-Fache des Kontingents; Claude rechnet zusätzliche Nutzung über Guthaben ab. Die Einstellung gilt für alle Kampagnen, die dieses Modell verwenden.",
  "On": "An",
  "Off": "Aus",
  "Use an agent you already have": "Vorhandenen Agenten nutzen",
  "Claude Code, Codex, opencode, Grok Build or Pi tells the story on its own sign-in. It gets none of its own tools: only the table's rules, turn by turn, the same as the built-in storyteller.": "Claude Code, Codex, opencode, Grok Build oder Pi erzählen über ihr eigenes Konto. Genau wie der eingebaute Erzähler erhalten sie Zug für Zug nur die Spielregeln, ohne Zugriff auf ihre Werkzeuge.",
  "Add it anyway": "Trotzdem hinzufügen",
  "Check again": "Erneut prüfen",
  "Agent program": "Agentenprogramm",
  "Agents": "Agenten",
  "not installed": "Nicht installiert",
  "not available here": "Hier nicht verfügbar",
  "sign in needed": "Anmeldung erforderlich",
  "needs attention": "Einrichtung prüfen",
  "ready": "Bereit",
  "Looking for your agents": "Agenten werden gesucht",
  "Checking which agent programs this computer has...": "Die App sucht nach installierten Agentenprogrammen …",
  "Not chosen yet.": "Noch nicht ausgewählt.",
  "ComfyUI on this computer paints the pictures.": "ComfyUI erzeugt die Bilder lokal.",
  "OpenAI paints the pictures, on your key.": "OpenAI erzeugt die Bilder über deinen API-Schlüssel.",
  "OpenAI's voices read the story aloud.": "Stimmen von OpenAI lesen die Geschichte vor.",
  "Kokoro reads the story aloud.": "Kokoro liest die Geschichte vor.",
  "The story is read on screen.": "Die Geschichte erscheint nur als Text.",
  "{agent} was not found on this machine.": "{agent} wurde auf diesem Computer nicht gefunden.",
  "{agents} cannot play the full rules, so it is left off the list.": "{agents} unterstützt nicht alle Regeln und wird deshalb nicht angezeigt.",
  "{agents} cannot play the full rules, so they are left off the list.": "Diese Agenten unterstützen nicht alle Regeln und werden deshalb nicht angezeigt: {agents}.",
  "Not available here.": "Hier nicht verfügbar.",
  "{agent} is installed but not signed in. Sign it in once in a terminal, then check again.": "{agent} ist installiert, aber nicht angemeldet. Melde dich einmal im Terminal an und prüfe es dann erneut.",
  "{agent} is not installed. Install it in a terminal, sign it in, then check again.": "{agent} ist nicht installiert. Installiere es im Terminal, melde dich an und prüfe es dann erneut."
};

export function appLanguage(choice: AppLanguageChoice, tag: string): AppLanguage {
  if (choice !== "auto") return choice;
  const language = tag.split("-")[0]?.toLowerCase();
  return language === "fr" || language === "es" || language === "de" ? language : "en";
}

export function shellText(key: string, language = appLanguage(readAppLanguageChoice(), document.documentElement.lang)): string {
  const german = language === "de" && Object.hasOwn(GERMAN_SHELL_TEXT, key) ? GERMAN_SHELL_TEXT[key] : undefined;
  if (german !== undefined) return german;
  const values = Object.hasOwn(SHELL_LABELS, key) ? SHELL_LABELS[key] : undefined;
  if (language === "en" || !values) return key;
  return values[language === "de" ? 0 : language === "fr" ? 1 : 2];
}

function hasShellText(key: string): boolean {
  return Object.hasOwn(SHELL_LABELS, key) || Object.hasOwn(GERMAN_SHELL_TEXT, key);
}

export function formatShellText(
  key: string, values: Readonly<Record<string, string | number>>,
  language = appLanguage(readAppLanguageChoice(), document.documentElement.lang),
): string {
  return shellText(key, language).replace(/\{(\w+)\}/g, (original, name: string) => {
    if (!Object.hasOwn(values, name)) return original;
    const value = values[name];
    return typeof value === "number" && language === "de" ? new Intl.NumberFormat("de").format(value) : String(value);
  });
}

// These stay bound to the same node so a live language switch never rewrites
// an input value, checkbox, or progress state.
const computedText = new WeakMap<HTMLElement, () => string>();
export function localizeShellComputed<T extends HTMLElement>(node: T, render: () => string): T {
  delete node.dataset.shellText;
  computedText.set(node, render);
  node.dataset.shellComputed = "";
  node.textContent = render();
  return node;
}

export function localizeShellPlaceholder(node: HTMLInputElement, key: string): void {
  if (hasShellText(key)) node.dataset.shellPlaceholder = key;
  else delete node.dataset.shellPlaceholder;
  node.placeholder = shellText(key);
}

// Update only marked UI labels, not the whole wizard: an in-progress setup,
// player input, and input focus should survive a language change.
export function localizeShellText<T extends HTMLElement>(node: T, key: string): T {
  computedText.delete(node);
  delete node.dataset.shellComputed;
  if (hasShellText(key)) node.dataset.shellText = key;
  else delete node.dataset.shellText;
  node.textContent = shellText(key);
  return node;
}

export function localizeShellLabel<T extends HTMLElement>(node: T, key: string): T {
  if (hasShellText(key)) {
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
  for (const node of root.querySelectorAll<HTMLElement>("[data-shell-computed]")) {
    const render = computedText.get(node);
    if (render) node.textContent = render();
  }
  for (const node of root.querySelectorAll<HTMLInputElement>("[data-shell-placeholder]")) {
    localizeShellPlaceholder(node, node.dataset.shellPlaceholder ?? "");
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
