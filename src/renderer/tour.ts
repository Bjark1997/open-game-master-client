// The guided tour: a spotlight on the three things a newcomer needs on the
// title screen, with a short card for each. Runs once on first launch and
// again whenever Help or Settings asks for it; everything else is in the
// user guide (help.ts), read when it is wanted. The decisions (which steps
// apply, where the card goes) are in src/shared/tour-logic.ts; this file
// owns the overlay, the drawer, the keyboard and the clock.
import {
  markTourSeen,
  placeCard,
  resolveSteps,
  tourSeen,
  type ResolvedStep,
  type TourStep,
} from "../shared/tour-logic.js";
import { el, iconButton, shellButton, shellElement } from "./dom.js";
import { closeDrawer, drawerElement, isDrawerOpen, openDrawer } from "./drawer.js";
import { formatShellText, localizeShellComputed, localizeShellLabel } from "./shell-language.js";
import { isAndroid, state } from "./state.js";

export const APP_TOUR_ID = "app";

// data-tour values are set where the elements are built (home.ts,
// chrome.ts). Each card speaks only of what its spotlight is on, and a step
// whose target is not on screen is skipped: the first one shows only while
// the device world has yet to begin.
export const APP_TOUR_STEPS: TourStep[] = [
  {
    id: "begin",
    title: "Play your own world",
    body: `Start playing sets one up on this ${isAndroid ? "device" : "computer"}.`,
    anchors: ["hero-begin"],
  },
  {
    id: "join",
    title: "Join a friend's table",
    body: "Got a room code or an invite link? Enter it here.",
    anchors: ["home-invite"],
  },
  {
    id: "tools",
    title: "Guide, settings and menu",
    body: "The question mark opens the guide and the gear opens Settings. The round button is the menu, with your worlds and servers.",
    anchors: ["topbar-tools"],
  },
];

const SPOT_PAD = 6;

interface ActiveTour {
  id: string;
  steps: ResolvedStep[];
  index: number;
  screen: string;
  scrim: HTMLElement;
  spot: HTMLElement;
  // The dim over everything but the spotlight (home.css .tour-dim).
  dim: HTMLElement;
  card: HTMLElement;
  clock: number;
  // The spotlight's corner radius in px, read once from the sheet.
  radius: number;
  // The last spotlight box and card placement written, so a clock tick
  // that finds nothing moved writes nothing.
  lit: string;
  placed: string;
}

let active: ActiveTour | null = null;

export function isTourActive(): boolean {
  return active !== null;
}

function findAnchor(anchor: string): HTMLElement | null {
  const node = document.querySelector<HTMLElement>(`[data-tour="${anchor}"]`);
  // A node that is laid out (even off screen, like a closed drawer's items)
  // can be lit; one that is display: none cannot.
  return node && node.getClientRects().length > 0 ? node : null;
}

function currentTarget(tour: ActiveTour): HTMLElement | null {
  const step = tour.steps[tour.index];
  return step && step.anchor ? findAnchor(step.anchor) : null;
}

// The dim's clip-path: the whole window with the spotlight's rounded box
// cut out of it (even-odd fill). Every path has the same commands, so a
// move from one box to the next is one clip-path transition.
function holePath(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.min(radius, w / 2, h / 2);
  const n = (value: number): number => Math.round(value * 100) / 100;
  const arc = `A${n(r)} ${n(r)} 0 0 1`;
  return (
    `path(evenodd, "M0 0H${window.innerWidth}V${window.innerHeight}H0Z` +
    `M${n(x + r)} ${n(y)}H${n(x + w - r)}${arc} ${n(x + w)} ${n(y + r)}V${n(y + h - r)}${arc} ${n(x + w - r)} ${n(y + h)}` +
    `H${n(x + r)}${arc} ${n(x)} ${n(y + h - r)}V${n(y + r)}${arc} ${n(x + r)} ${n(y)}Z")`
  );
}

// Lays the spotlight over the step's target and the card beside it. Called
// on every frame that matters (resize, scroll, the drawer sliding) and on a
// slow clock, since a home re-render replaces the very element being lit.
// Most ticks find nothing moved and write nothing.
function position(): void {
  const tour = active;
  if (!tour) return;
  if (state.screenName !== tour.screen) {
    endTour();
    return;
  }
  const target = currentTarget(tour);
  const rect = target ? target.getBoundingClientRect() : null;
  // No target: the scrim dims the whole page and the light goes out where
  // it was, ready to move from there to the next step's target.
  tour.scrim.classList.toggle("dim", !rect);
  tour.spot.classList.toggle("none", !rect);
  tour.dim.classList.toggle("none", !rect);
  if (rect) {
    const x = rect.left - SPOT_PAD;
    const y = rect.top - SPOT_PAD;
    const w = rect.width + SPOT_PAD * 2;
    const h = rect.height + SPOT_PAD * 2;
    const lit = `${x},${y},${w},${h},${window.innerWidth},${window.innerHeight}`;
    if (lit !== tour.lit) {
      const first = tour.lit === "";
      tour.lit = lit;
      tour.spot.style.transform = `translate(${x}px, ${y}px)`;
      tour.spot.style.width = `${w}px`;
      tour.spot.style.height = `${h}px`;
      tour.dim.style.clipPath = holePath(x, y, w, h, tour.radius);
      if (first) {
        // The first light lands in place; from then on a move glides.
        void tour.spot.offsetWidth;
        tour.spot.classList.add("live");
        tour.dim.classList.add("live");
      }
    }
  }
  const placed = placeCard(
    rect ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : null,
    { width: tour.card.offsetWidth, height: tour.card.offsetHeight },
    { width: window.innerWidth, height: window.innerHeight },
  );
  const key = `${placed.top},${placed.left},${placed.side}`;
  if (key === tour.placed) return;
  tour.placed = key;
  tour.card.style.top = `${placed.top}px`;
  tour.card.style.left = `${placed.left}px`;
  tour.card.dataset.side = placed.side;
}

function schedulePosition(): void {
  requestAnimationFrame(position);
}

function fillCard(tour: ActiveTour): void {
  const resolved = tour.steps[tour.index];
  if (!resolved) return;
  const last = tour.index === tour.steps.length - 1;
  const head = el("div", "tour-head");
  const index = tour.index + 1;
  head.append(localizeShellComputed(el("span", "eyebrow"), () =>
    formatShellText("{index} of {total}", { index, total: tour.steps.length })));
  head.append(localizeShellLabel(iconButton("close", "End the tour", () => endTour(), "tour-close"), "End the tour"));
  const actions = el("div", "tour-actions");
  if (tour.index > 0) actions.append(shellButton("quiet", "Back", () => step(-1)));
  const next = shellButton("primary", last ? "Done" : "Next", () => step(1), last ? undefined : "chevronRight");
  actions.append(next);
  tour.card.replaceChildren(
    head,
    shellElement("h3", "", resolved.step.title),
    shellElement("p", "tour-body", resolved.body),
    actions,
  );
  next.focus({ preventScroll: true });
}

function showStep(tour: ActiveTour): void {
  const target = currentTarget(tour);
  // Drawer items need the drawer open; anything else needs it closed so it
  // does not sit over the page under the spotlight.
  const inDrawer = Boolean(target && drawerElement().contains(target));
  if (inDrawer) openDrawer();
  else if (isDrawerOpen()) closeDrawer();
  target?.scrollIntoView({ block: "center", inline: "nearest" });
  fillCard(tour);
  position();
  // The drawer slides for 340 ms; follow it in.
  setTimeout(schedulePosition, 120);
  setTimeout(schedulePosition, 380);
}

function step(delta: number): void {
  const tour = active;
  if (!tour) return;
  const next = tour.index + delta;
  if (next >= tour.steps.length) {
    endTour();
    return;
  }
  tour.index = Math.max(0, next);
  showStep(tour);
}

function onKey(event: KeyboardEvent): void {
  if (!active) return;
  if (event.key === "Escape") {
    event.preventDefault();
    endTour();
  } else if (event.key === "ArrowRight" || event.key === "Enter") {
    event.preventDefault();
    step(1);
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    step(-1);
  }
}

export function endTour(): void {
  const tour = active;
  if (!tour) return;
  active = null;
  markTourSeen(localStorage, tour.id);
  clearInterval(tour.clock);
  window.removeEventListener("resize", schedulePosition);
  window.removeEventListener("scroll", schedulePosition, true);
  document.removeEventListener("keydown", onKey, true);
  tour.scrim.remove();
  tour.spot.remove();
  tour.dim.remove();
  tour.card.remove();
  closeDrawer();
}

export function startTour(id: string, steps: readonly TourStep[]): void {
  endTour();
  const resolved = resolveSteps(steps, (anchor) => findAnchor(anchor) !== null);
  if (resolved.length === 0) return;
  const scrim = el("div", "tour-scrim");
  scrim.addEventListener("click", () => endTour());
  const spot = el("div", "tour-spot");
  const dim = el("div", "tour-dim");
  const card = el("div", "tour-card panel ornate grain");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "Guided tour");
  document.body.append(scrim, spot, dim, card);
  active = {
    id,
    steps: resolved,
    index: 0,
    screen: state.screenName,
    scrim,
    spot,
    dim,
    card,
    clock: window.setInterval(position, 400),
    radius: parseFloat(getComputedStyle(spot).borderRadius) || 0,
    lit: "",
    placed: "",
  };
  window.addEventListener("resize", schedulePosition);
  window.addEventListener("scroll", schedulePosition, true);
  document.addEventListener("keydown", onKey, true);
  showStep(active);
}

export function startAppTour(): void {
  startTour(APP_TOUR_ID, APP_TOUR_STEPS);
}

export function appTourSeen(): boolean {
  return tourSeen(localStorage, APP_TOUR_ID);
}

// First launch: once the home screen has painted and settled, walk through
// it. Anything that moved the player off home in the meantime (a deep
// link landing on a sign-in) waits for the next launch instead.
export function maybeStartAppTour(): void {
  if (appTourSeen()) return;
  setTimeout(() => {
    if (state.screenName === "home" && !isTourActive()) startAppTour();
  }, 600);
}
