// The admin page's calls (server/admin.mjs).
export interface AdminUser {
  id: string;
  name: string;
  displayName: string;
  avatar: number;
  admin: boolean;
  created: number;
  /** the group of people they're in ("main" until an admin moves them) */
  group: string;
  online: boolean;
  on?: string[];
  lastSeen: number;
  updates: { enabled: boolean; lastRun: number; lastResult: { checked?: number; newChapters?: number; failed?: number } | null; devices: number };
}
/** People see only those in their own group, and the admins. */
export interface PeopleGroup {
  id: string;
  name: string;
  /** the extensions (pkg) they don't have */
  hidden: string[];
}
export interface InstalledExtension {
  pkg: string;
  name: string;
  lang: string;
  kind?: string;
}
export const MAIN_GROUP = 'main';
export interface ExtensionUpdateEntry {
  at: number;
  pkg: string;
  name: string;
  from: string;
  to: string;
  ok?: boolean;
  error?: string;
}
export interface ExtensionUpdates {
  enabled: boolean;
  off: boolean;
  hours: number;
  lastRun: number;
  nextRun: number;
  running: boolean;
  lastResult: { checked?: number; updated?: number; failed?: number; repoErrors?: number; unknownRepo?: number; error?: string } | null;
  log: ExtensionUpdateEntry[];
  pending: ExtensionUpdateEntry[];
}
export interface FailingSource {
  kind: 'manga' | 'anime';
  sourceId: string;
  name: string | null;
  count: number;
  last: number;
  lastError: string | null;
  ops: Record<string, number>;
}
export interface SourceChecks {
  enabled: boolean;
  off: boolean;
  running: boolean;
  lastRun: number;
  sources: { kind: 'manga' | 'anime'; sourceId: string; name: string; count: number; ok: boolean; error?: string | null; at: number; fails: number; since?: number }[];
}
export interface Invite {
  id: string;
  token: string;
  note: string;
  group: string;
  uses: number;
  used: string[];
  created: number;
  createdBy: string;
  expires: number;
  revoked: boolean;
  open: boolean;
}
export interface Problem {
  id: string;
  at: number;
  name: string;
  app: string;
  text: string;
}
/** books people keep on the server: the space each person has in MB (0: none), and where */
export interface BookSettings {
  limitMb: number;
  dir: string;
  maxSize: number;
}

export interface Overview {
  server: { version: string; startedAt: number; node: string; platform: string; memory: number; heap: number; systemFree: number; systemTotal: number };
  runner: { status: string; error: string | null; startedAt: number; restarts: number; memory: number | null; memoryLimit: string };
  users: AdminUser[];
  groups: PeopleGroup[];
  installed: InstalledExtension[];
  online: number;
  extensions: { count: number; anime: number; unknownRepo: number } | null;
  extensionUpdates: ExtensionUpdates;
  failing: FailingSource[];
  storage: { label: string; size: number; files: number }[];
  backups: { backups: { name: string; at: number; size: number }[]; keep: number; nextAt: number; off: boolean; copy: { dir: string; count: number; newest: number; sameDisk: boolean; error: string | null } | null };
  sourceChecks: SourceChecks;
  books?: BookSettings;
  invites: number;
}

/** an error the site ran into in someone's browser */
export interface SeenError {
  text: string;
  version: string;
  page: string;
  count: number;
  /** the names of who ran into it, the last one first */
  who: string[];
  first: number;
  last: number;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/__admin${path}`, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

export const adminApi = {
  overview: () => call<Overview>('GET', '/overview'),
  backup: () => call<{ backups: Overview['backups'] }>('POST', '/backup'),
  extensionUpdates: () => call<ExtensionUpdates>('GET', '/extension-updates'),
  setExtensionUpdates: (patch: { enabled?: boolean; hours?: number }) => call<ExtensionUpdates>('POST', '/extension-updates', patch),
  runExtensionUpdates: () => call<ExtensionUpdates>('POST', '/extension-updates/run'),
  setSourceChecks: (enabled: boolean) => call<SourceChecks>('POST', '/source-checks', { enabled }),
  runSourceChecks: () => call<SourceChecks>('POST', '/source-checks/run'),
  setBooks: (limitMb: number) => call<BookSettings>('POST', '/books', { limitMb }),
  problems: () => call<{ problems: Problem[] }>('GET', '/problems'),
  deleteProblem: (id: string) => call<{ problems: Problem[] }>('DELETE', `/problems/${id}`),
  errors: () => call<{ items: SeenError[]; server: string[] }>('GET', '/errors'),
  clearErrors: () => call('DELETE', '/errors'),
  invites: () => call<{ invites: Invite[] }>('GET', '/invites'),
  createInvite: (o: { uses: number; days: number; note: string; group: string }) => call<{ invite: Invite }>('POST', '/invites', o),
  /** no `id`: a new group. `people` (ids): who's in it; whoever is left out goes back to the main one */
  saveGroup: (id: string | null, o: { name: string; people?: string[]; hidden?: string[] }) => call<{ id: string; groups: PeopleGroup[] }>('POST', `/groups${id ? `/${id}` : ''}`, o),
  deleteGroup: (id: string) => call<{ groups: PeopleGroup[] }>('DELETE', `/groups/${id}`),
  revokeInvite: (id: string) => call<{ invites: Invite[] }>('DELETE', `/invites/${id}`),
};

export const inviteLink = (i: Invite) => `${location.origin}/__invite/${i.token}`;
