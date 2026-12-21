// The bell's own system notification, on the phone. The server's bell
// (src/components/NotificationBell.tsx there) announces news that lands
// while its page is hidden ("Recap ready", a session moved, a reminder)
// with the web Notification API, which the desktop app has and Android's
// WebView does not. This stands in for it on the app's own game screens and
// posts through @capacitor/local-notifications, the road the offer
// notifications already take, on a channel of its own. No push service:
// it hears what the bell hears while the app is open or in the background.
// The plugin is injected, so the tests need no device.
import type { LocalNotificationsPort } from "./offer-notices";

export const BELL_CHANNEL = "table-news";

export interface BellNoticesDeps {
  notifications: LocalNotificationsPort & {
    requestPermissions(): Promise<{ display: string }>;
  };
}

// A stable number per bell item (its tag), so the same news is posted once.
export function bellNotificationNumber(tag: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < tag.length; index += 1) {
    hash ^= tag.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  // Apart from the offers' numbers (100,000 up to two billion and a bit).
  return 2_100_000_000 + (hash % 40_000_000);
}

type Permission = "default" | "granted" | "denied";

function permissionOf(display: string): Permission {
  if (display === "granted") return "granted";
  if (display === "denied") return "denied";
  return "default";
}

// A Notification class for the page: permission follows the phone's grant,
// and each new Notification(title, { body, tag }) posts one.
export function createBellNotification(deps: BellNoticesDeps) {
  const { notifications } = deps;
  let permission: Permission = "default";
  let channel: Promise<void> | null = null;
  const posted = new Set<string>();

  void notifications
    .checkPermissions()
    .then((status) => (permission = permissionOf(status.display)))
    .catch(() => undefined);

  async function post(title: string, body: string, tag: string): Promise<void> {
    if (permission !== "granted" || !body) return;
    if (tag && posted.has(tag)) return;
    if (tag) posted.add(tag);
    channel ??= notifications
      .createChannel({ id: BELL_CHANNEL, name: "Table news", description: "Recaps ready, sessions planned or moved, reminders", importance: 3, visibility: 0 })
      .catch(() => undefined);
    await channel;
    await notifications
      .schedule({
        notifications: [
          {
            id: bellNotificationNumber(tag || `${title}\n${body}`),
            title: title.slice(0, 120),
            body: body.slice(0, 400),
            channelId: BELL_CHANNEL,
            smallIcon: "ic_stat_world",
            autoCancel: true,
          } as never,
        ],
      })
      .catch(() => undefined);
  }

  return class BellNotification {
    static get permission(): Permission {
      return permission;
    }

    static async requestPermission(): Promise<Permission> {
      try {
        const status = await notifications.requestPermissions();
        permission = permissionOf(status.display);
      } catch {
        // Asked and not answered: stays as it was.
      }
      return permission;
    }

    readonly title: string;
    onclick: (() => void) | null = null;

    constructor(title: string, options: { body?: string; tag?: string } = {}) {
      this.title = String(title ?? "");
      void post(this.title, String(options.body ?? ""), String(options.tag ?? ""));
    }

    close(): void {
      // The phone's notification stays until it is seen or swiped.
    }
  };
}

// Laid on the page only where the WebView has no Notification of its own.
export function installBellNotices(target: { Notification?: unknown }, deps: BellNoticesDeps): boolean {
  if (typeof target.Notification !== "undefined") return false;
  Object.defineProperty(target, "Notification", { configurable: true, writable: true, value: createBellNotification(deps) });
  return true;
}
