// Small flags for the language picker, drawn here rather than as emoji:
// Windows shows a flag emoji as two letters. The same drawings as the
// server's src/components/ui/LanguageFlag.tsx, each at 3:2 and simplified
// where a full emblem would not read at 20px.

function star(cx: number, cy: number, r: number): string {
  const points = Array.from({ length: 10 }, (_, i) => {
    const radius = i % 2 ? r * 0.382 : r;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    return `${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`;
  });
  return `<polygon points="${points.join(" ")}" fill="#FFFF00"/>`;
}

const vertical = (a: string, b: string, c: string): string =>
  `<rect width="10" height="20" fill="${a}"/><rect x="10" width="10" height="20" fill="${b}"/><rect x="20" width="10" height="20" fill="${c}"/>`;
const horizontal = (a: string, b: string, c: string): string =>
  `<rect width="30" height="7" fill="${a}"/><rect y="6.67" width="30" height="6.67" fill="${b}"/><rect y="13.33" width="30" height="6.67" fill="${c}"/>`;

const FLAGS: Readonly<Record<string, string>> = {
  gb:
    '<rect width="30" height="20" fill="#012169"/>' +
    '<path d="M0 0L30 20M30 0L0 20" stroke="#fff" stroke-width="4"/>' +
    '<path d="M0 0L30 20M30 0L0 20" stroke="#C8102E" stroke-width="1.6"/>' +
    '<path d="M15 0V20M0 10H30" stroke="#fff" stroke-width="6"/>' +
    '<path d="M15 0V20M0 10H30" stroke="#C8102E" stroke-width="3.4"/>',
  fr: vertical("#0055A4", "#fff", "#EF4135"),
  es: '<rect width="30" height="20" fill="#AA151B"/><rect y="5" width="30" height="10" fill="#F1BF00"/>',
  de: horizontal("#000", "#DD0000", "#FFCE00"),
  cn: '<rect width="30" height="20" fill="#EE1C25"/>' + star(5, 5, 3) + star(10, 2, 1) + star(12, 4, 1) + star(12, 7, 1) + star(10, 9, 1),
  tr:
    '<rect width="30" height="20" fill="#E30A17"/><circle cx="10" cy="10" r="5" fill="#fff"/>' +
    '<circle cx="11.25" cy="10" r="4" fill="#E30A17"/>' +
    '<path fill="#fff" d="m17.7 7.5.6 1.9h2l-1.6 1.2.6 1.9-1.6-1.2-1.6 1.2.6-1.9-1.6-1.2h2z"/>',
  ru: horizontal("#fff", "#0039A6", "#D52B1E"),
};

// A language of the menus to its flag: its own code where a flag shares it,
// else the one named here. English wears the flag the server's English table
// language wears.
const LANGUAGE_FLAGS: Readonly<Record<string, string>> = { en: "gb", zh: "cn" };

// Decorative: the language's name always stands beside it. A language with
// no flag drawn yet gets an empty frame of the same size, so its row lines up.
export function languageFlag(language: string): SVGSVGElement {
  const code = (Object.hasOwn(LANGUAGE_FLAGS, language) ? LANGUAGE_FLAGS[language] : undefined) ?? language;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 30 20");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.classList.add("flag");
  svg.innerHTML = (Object.hasOwn(FLAGS, code) ? FLAGS[code] : undefined) ?? "";
  return svg;
}
