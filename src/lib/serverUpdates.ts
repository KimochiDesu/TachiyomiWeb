// The server's own library updates and new-chapter notifications (server/updater.mjs).

export interface ServerUpdates {
  enabled: boolean;
  hours: number;
  months: number;
  skipCompleted: boolean;
  /** Social's notifications (recommendations, messages, watch party invites) on the devices signed up */
  social: boolean;
  /** nothing is sent between these times ("22:00"), then one summary; an older server has none */
  quiet?: { from: string; to: string; zone: string } | null;
  lastRun: number;
  lastResult: { at: number; checked: number; newChapters: number; failed: number } | null;
  running: boolean;
  pushKey: string;
  pushCount: number;
}

async function call(path: string, body?: unknown): Promise<any> {
  const r = await fetch(`/__account/${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
  return data;
}

/** null when this server doesn't do updates (an older one, or the website opened without its server). */
export async function getServerUpdates(): Promise<ServerUpdates | null> {
  try {
    const s = await call('updates');
    return typeof s?.enabled === 'boolean' ? s : null;
  } catch {
    return null;
  }
}

export const setServerUpdates = (patch: Partial<Pick<ServerUpdates, 'enabled' | 'hours' | 'months' | 'skipCompleted' | 'social' | 'quiet'>>): Promise<ServerUpdates> => call('updates', patch);
export const runServerUpdate = (): Promise<ServerUpdates> => call('updates/run', {});

// ---------- notifications ----------
// In the Windows app (its web view has no web push) the server sends notifications over Social's live connection
// instead, and the page shows them while the app runs.
export const inDesktopApp = () => !!(window as { __twDesktop?: boolean }).__twDesktop;
const DESKTOP_KEY = 'tw-desktop-notify';
const desktopOn = () => localStorage.getItem(DESKTOP_KEY) === '1' && 'Notification' in window && Notification.permission === 'granted';

export const pushSupported = () =>
  inDesktopApp() ? 'Notification' in window : 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;

/** A notification from the server's live connection, shown here when this is the Windows app with them turned on. */
export function showLiveNotification(n: { title: string; body?: string; url?: string; tag?: string }) {
  if (!inDesktopApp() || !desktopOn()) return;
  const shown = new Notification(n.title, { body: n.body, tag: n.tag, icon: '/icon-512.png' });
  shown.onclick = () => {
    shown.close();
    (window as { ipc?: { postMessage(m: string): void } }).ipc?.postMessage('focus');
    window.focus();
    if (n.url) window.dispatchEvent(new CustomEvent('tw-navigate', { detail: n.url }));
  };
}

async function registration() {
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) throw new Error("This browser hasn't set up the site's offline support yet: reload the page and try again");
  return reg;
}

/** Whether this browser is signed up for notifications. */
export async function pushEnabledHere(): Promise<boolean> {
  if (inDesktopApp()) return desktopOn();
  if (!pushSupported()) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!(await reg?.pushManager.getSubscription()) && Notification.permission === 'granted';
}

export async function enablePush(key: string) {
  if (inDesktopApp()) {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error("This version of the Windows app can't show notifications: get the latest one from the GitHub releases page");
    localStorage.setItem(DESKTOP_KEY, '1');
    return;
  }
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for this site in the browser');
  const reg = await registration();
  const old = await reg.pushManager.getSubscription();
  const sub = old ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(key) }));
  await call('push', { subscription: sub.toJSON() });
}

export async function disablePush() {
  if (inDesktopApp()) return localStorage.removeItem(DESKTOP_KEY);
  const reg = await registration();
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  await call('push/remove', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

export const testPush = async (): Promise<{ sent: number }> => {
  if (inDesktopApp()) {
    showLiveNotification({ title: 'Tachiyomi Web', body: 'Notifications work: new chapters, recommendations and messages show up like this while the app runs.', tag: 'test' });
    return { sent: desktopOn() ? 1 : 0 };
  }
  return call('push/test', {});
};

function fromB64u(s: string) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
