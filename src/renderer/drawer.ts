// The navigation drawer: a slide-in panel on phones and tablets, a fixed
// left rail from 1100 px up (the CSS decides which; this file only fills
// it and tracks open or closed). It holds the profile, the Hosts list that
// replaced the old server-list screen, and the doors to everything else.
import { el, icon, iconButton, shellElement, statusDot } from "./dom.js";
import { formatShellText, localizeShellComputed, localizeShellLabel, localizeShellTitle } from "./shell-language.js";
import { hostStatusLabel, relativeTime } from "../shared/home-view-logic.js";
import { renderHelp } from "./help.js";
import { renderLocalAi } from "./local-ai.js";
import { playLocal } from "./local.js";
import { connectServer, forgetServer, renderAdd, renderDeleteAccount, scanInvite } from "./servers.js";
import { renderSettings } from "./settings.js";
import { DEVICE, isAndroid, setPreferredHost, state } from "./state.js";
import type { HomeHost, ServerSummary } from "../shared/types";

const root = document.getElementById("app") as HTMLDivElement;
const drawer = el("aside", "drawer");
const scrim = el("div", "scrim");

export function createDrawer(): { drawer: HTMLElement; scrim: HTMLElement } {
  localizeShellLabel(drawer, "Navigation", false);
  scrim.addEventListener("click", () => closeDrawer());
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeDrawer();
  });
  return { drawer, scrim };
}

// The drawer node itself, for the tour to tell a drawer item from a page
// element (the former needs the drawer open on a phone).
export function drawerElement(): HTMLElement {
  return drawer;
}

// The menu slides in from the edge on every width: the title screen owns
// the whole window, so there is no rail beside it any more.
export function isDrawerOpen(): boolean {
  return root.classList.contains("drawer-open");
}

export function openDrawer(): void {
  root.classList.add("drawer-open");
}

export function closeDrawer(): void {
  root.classList.remove("drawer-open");
}

export function toggleDrawer(): void {
  if (root.classList.contains("drawer-open")) closeDrawer();
  else openDrawer();
}

function feedHost(id: string): HomeHost | undefined {
  return state.feed?.hosts.find((host) => host.id === id);
}

function localDotStatus(): string {
  switch (state.local.state) {
    case "running":
      return "online";
    case "starting":
      return "starting";
    default:
      return "offline";
  }
}

function profile(): HTMLElement {
  const wrap = el("div", "drawer-profile");
  const name = state.local.state === "unavailable" ? "" : state.local.username;
  wrap.append(el("span", "avatar", (name || "?").slice(0, 1).toUpperCase()));
  const text = el("div", "grow");
  if (state.local.state === "unavailable") {
    text.append(shellElement("div", "name", "No device world"), shellElement("div", "detail", "Connect to a server to play"));
  } else {
    text.append(name ? el("div", "name", name) : shellElement("div", "name", "Adventurer"), shellElement("div", "detail", "On this device"));
  }
  wrap.append(text);
  return wrap;
}

function navItem(
  iconName: Parameters<typeof icon>[0],
  label: string,
  onClick: (btn: HTMLButtonElement) => void,
  tour = "",
): HTMLButtonElement {
  const btn = el("button", "nav-item");
  btn.type = "button";
  if (tour) btn.dataset.tour = tour;
  btn.append(icon(iconName), shellElement("span", "grow", label));
  btn.addEventListener("click", () => {
    closeDrawer();
    onClick(btn);
  });
  return btn;
}

function hostRow(
  iconName: Parameters<typeof icon>[0],
  label: HTMLElement,
  detail: HTMLElement,
  status: string,
  onClick: (btn: HTMLButtonElement) => void,
): { row: HTMLElement; main: HTMLButtonElement } {
  const row = el("div", "host-row");
  const main = el("button", "host-main");
  main.type = "button";
  main.append(icon(iconName));
  const text = el("span", "grow");
  text.append(label);
  if (detail.textContent) text.append(detail);
  main.append(text, statusDot(status));
  localizeShellTitle(main, hostStatusLabel({ status } as HomeHost));
  main.addEventListener("click", () => {
    closeDrawer();
    onClick(main);
  });
  row.append(main);
  return { row, main };
}

function serverRow(server: ServerSummary): HTMLElement {
  const host = feedHost(server.id);
  const status = host?.status ?? (server.hasToken ? "offline" : "needsLogin");
  const detail = localizeShellComputed(el("span", "detail"), () => {
    if (!host || host.status === "online" || !host.lastSeenAt) return server.username;
    const seen = formatShellText("last seen {time}", { time: relativeTime(host.lastSeenAt, Date.now(), (key, values = {}) => formatShellText(key, values)) });
    return `${server.username} · ${seen}`;
  });
  const { row } = hostRow("server", el("span", "name", server.name || server.origin), detail, status, (btn) =>
    void connectServer(server, btn),
  );
  // Icon only: a word here squeezes the host name out of a 240 px rail.
  // Deleting the account there needs a live session; without one the
  // button explains itself on hover and the sign-in path is the row itself.
  const removeLabel = server.hasToken ? "Delete my account on this server" : "Sign in first to delete your account here";
  const remove = localizeShellLabel(iconButton(
    "trash",
    removeLabel,
    () => {
      closeDrawer();
      renderDeleteAccount(server);
    },
    "forget",
  ), removeLabel);
  remove.disabled = !server.hasToken;
  row.append(remove);
  row.append(localizeShellLabel(iconButton("close", "Forget this server", () => void forgetServer(server), "forget"), "Forget this server"));
  return row;
}

function hosts(): HTMLElement {
  const wrap = el("div", "drawer-hosts");
  wrap.dataset.tour = "hosts";
  wrap.append(shellElement("div", "drawer-eyebrow", "Hosts"));
  if (state.local.state !== "unavailable") {
    const detail = state.local.username ? el("span", "detail", state.local.username)
      : shellElement("span", "detail", state.local.firstRun ? "Not started yet" : "");
    wrap.append(
      // The world's home is the app's: tapping it makes it the host the
      // title screen's menu opens on, and wakes it.
      hostRow(isAndroid ? "globe" : "monitor", shellElement("span", "name", DEVICE), detail, localDotStatus(), (btn) => {
        if (!state.local.firstRun) setPreferredHost("local");
        void playLocal(btn);
      }).row,
    );
  }
  for (const server of state.servers) wrap.append(serverRow(server));
  return wrap;
}

// The privacy policy and terms, reachable from every screen: the policy must
// be readable inside the app, and the drawer is the one place that is always
// a tap away. Both hosts open it in the system browser: Electron through the
// window-open handler target=_blank triggers, Capacitor because any
// navigation off the app origin becomes an ACTION_VIEW intent.
function legal(): HTMLElement {
  const wrap = el("div", "drawer-legal");
  for (const [label, href] of [
    ["Privacy policy", "https://opengamemaster.com/privacy/"],
    ["Terms", "https://opengamemaster.com/terms/"],
  ] as const) {
    const link = shellElement("a", "", label);
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    wrap.append(link);
  }
  return wrap;
}

export function renderDrawer(): void {
  const items: HTMLElement[] = [profile(), hosts()];
  const nav = el("nav", "drawer-nav");
  nav.append(
    navItem("plus", "Add a server", () => renderAdd(state.joinIntent?.origin ?? ""), "add-server"),
  );
  nav.append(
    window.odm.scanInvite
      ? navItem("qr", "Scan / paste invite", (btn) => void scanInvite(btn), "invite")
      : navItem("link", "Paste invite or code", () => renderAdd(state.joinIntent?.origin ?? ""), "invite"),
  );
  // Story AI is chosen on the world's first run; the door only makes sense
  // once that world exists.
  if (state.local.state !== "unavailable" && !state.local.firstRun) {
    nav.append(navItem("sparkles", "Story AI", () => renderLocalAi(true), "drawer-story-ai"));
  }
  // Settings and the guide sit in the topbar of every screen too; here
  // they keep the menu complete for anyone who looks for them in it.
  nav.append(navItem("gear", "Settings", () => renderSettings(), "drawer-settings"));
  nav.append(navItem("help", "Help & guide", () => renderHelp(), "drawer-help"));
  items.push(nav, legal());
  drawer.replaceChildren(...items);
}
