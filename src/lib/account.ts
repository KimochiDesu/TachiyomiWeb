// Which account this device is signed in to, keeping accounts apart on a shared device,
// and the account settings calls (Settings → Account).
import { db } from '../db';
import { markLocalOnly, resetSyncState } from './sync';
import { createStore } from './store';

const ACCOUNT_KEY = 'tw.account';

export interface Me {
  name: string;
  id: string;
  admin: boolean;
  displayName: string;
  /** picture version (0 = none) */
  avatar: number;
}
export interface AccountUser {
  name: string;
  id: string;
  admin: boolean;
  created: number;
  displayName: string;
  avatar: number;
}

export interface AccountState {
  /** null without accounts (an open server) or before it loaded */
  me: Me | null;
  accounts: boolean;
  /** may install and remove extensions, and manage accounts */
  admin: boolean;
  loaded: boolean;
  /** an admin trying out what this person (their name) may see and do */
  viewAs?: string;
}
export const accountStore = createStore<AccountState>({ me: null, accounts: !!signedInId(), admin: false, loaded: false });

/** The account id from the server's (readable) tw_user cookie. */
export function signedInId(): string | null {
  const m = document.cookie.match(/(?:^|;\s*)tw_user=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

/**
 * Runs before the app starts. When a different account signs in on this device, the previous
 * account's library, history and downloads are removed here first, so they never sync into the new one.
 */
export async function prepareAccount() {
  const id = signedInId();
  if (!id) return;
  const previous = localStorage.getItem(ACCOUNT_KEY);
  // (a name instead of an id: stored by the first version with accounts, same person)
  if (previous !== null && previous.startsWith('u_') && previous !== id) {
    resetSyncState();
    const tables = db.tables.filter((t) => t.name !== 'repoCache');
    await db.transaction('rw', tables, async () => {
      markLocalOnly();
      for (const t of tables) await t.clear();
    });
  }
  localStorage.setItem(ACCOUNT_KEY, id);
}

export async function loadAccount() {
  try {
    const res = await fetch('/__me', { credentials: 'same-origin' });
    if (!res.ok) throw new Error();
    const me = await res.json();
    accountStore.set({ me: me.accounts ? me : null, admin: !!me.admin, accounts: !!me.accounts, loaded: true, viewAs: me.viewAs });
  } catch {
    // offline, or static hosting without the Node server
    accountStore.set((s) => ({ ...s, loaded: true }));
  }
}

/** Admins: use the site with this account's rights, until you go back (null). Your library stays your own. */
export function viewAs(id: string | null) {
  document.cookie = `tw_view=${id ?? ''}; path=/; SameSite=Lax${id ? '' : '; Max-Age=0'}`;
  location.href = id ? '/library' : '/more/admin';
}

export function signOut() {
  location.href = '/__logout';
}

export function avatarUrl(u: { id: string; avatar: number }) {
  return u.avatar ? `/__account/avatar/${u.id}?v=${u.avatar}` : null;
}

// ---------- account settings ----------

async function call<T = any>(method: string, path: string, body?: unknown, raw?: Blob): Promise<T> {
  const res = await fetch(`/__account${path}`, {
    method,
    credentials: 'same-origin',
    headers: raw ? { 'Content-Type': raw.type } : body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  if (data.me) {
    // keep this device's record of who is signed in, so a rename doesn't look like another account
    localStorage.setItem(ACCOUNT_KEY, data.me.id);
    accountStore.set((s) => ({ ...s, me: data.me, admin: data.me.admin }));
  }
  return data;
}

export const accountApi = {
  get: () => call<{ me: Me; apps?: AppDevice[]; users?: AccountUser[] }>('GET', ''),
  /** signs every phone and every other browser out */
  signOutApps: () => call<{ apps: AppDevice[] }>('POST', '/apps/signout', {}),
  changePassword: (current: string, password: string) => call('POST', '/password', { current, password }),
  changeName: (current: string, name: string) => call('POST', '/name', { current, name }),
  setDisplayName: (displayName: string) => call('POST', '/profile', { displayName }),
  setAvatar: (image: Blob) => call('PUT', '/avatar', undefined, image),
  removeAvatar: () => call('DELETE', '/avatar'),
  addUser: (name: string, password: string, admin: boolean) => call<{ users: AccountUser[] }>('POST', '/users', { name, password, admin }),
  updateUser: (name: string, change: { password?: string; admin?: boolean; name?: string }) =>
    call<{ users: AccountUser[] }>('POST', `/users/${encodeURIComponent(name)}`, change),
  removeUser: (name: string) => call<{ users: AccountUser[] }>('DELETE', `/users/${encodeURIComponent(name)}`),
};

/** A phone signed in to the Android app */
/** a phone in the Android app, or a browser */
export interface AppDevice {
  browser?: boolean;
  /** the browser that's asking */
  here?: boolean;
  /** when the browser was last used, to the hour */
  seen?: number;
  device: string;
  created: number;
}

export const MAX_GIF_AVATAR = 10 * 1024 * 1024;

/** The image type of an animated picture (GIF, animated WebP or animated PNG), or null. */
async function animatedType(file: File): Promise<string | null> {
  const b = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
  const text = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (text(0, 4) === 'GIF8') return 'image/gif';
  // VP8X header with the animation flag (most "GIFs" saved from Giphy, Tenor or Discord)
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP' && text(12, 16) === 'VP8X' && b[20] & 0x02) return 'image/webp';
  if (b[0] === 0x89 && text(1, 4) === 'PNG') {
    const view = new DataView(b.buffer);
    for (let i = 8; i + 8 <= b.length; ) {
      const chunk = text(i + 4, i + 8);
      if (chunk === 'acTL') return 'image/png';
      if (chunk === 'IDAT') break;
      i += 12 + view.getUint32(i);
    }
  }
  return null;
}

/**
 * Makes a profile picture: square-cropped and shrunk to 256 px. Animated pictures are kept as they are,
 * because redrawing one on a canvas keeps only the first frame; the app crops them when showing them.
 */
export async function prepareAvatar(file: File): Promise<Blob> {
  const animated = await animatedType(file);
  if (animated) {
    if (file.size > MAX_GIF_AVATAR) throw new Error(`That animation is ${(file.size / 1024 / 1024).toFixed(1)} MB; animated pictures can be at most 10 MB`);
    // must be something the browser can actually show
    (await createImageBitmap(file)).close();
    return file.slice(0, file.size, animated);
  }
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const g = canvas.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 256, 256);
  bitmap.close();
  const blob = (type: string) => new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, 0.88));
  const webp = await blob('image/webp');
  const out = webp?.type === 'image/webp' ? webp : await blob('image/jpeg');
  if (!out) throw new Error("Couldn't read that picture");
  return out;
}
