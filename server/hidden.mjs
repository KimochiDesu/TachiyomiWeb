// Extensions the admins hide from a group of people (Admin → Groups): for them they aren't on this server. They're left
// out of what the website and the app list, and their sources don't answer (server/runner.mjs). Admins have all of them.
// The app installs its own copies: it leaves these out of Browse, but can't be kept from a site someone adds by hand.
// Kept in <SYNC_DATA>/hidden-extensions.json: { group: { pkg: [source id] } }.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { addSources } from './nsfw.mjs';
import { listUsers, UserError } from './users.mjs';

const FILE = () => resolve(process.env.SYNC_DATA ?? 'data/sync', 'hidden-extensions.json');
let all;
function load() {
  if (all) return all;
  try {
    all = JSON.parse(readFileSync(FILE(), 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e; // a damaged file must not show everything again
    all = {};
  }
  return all;
}
function save(next) {
  mkdirSync(dirname(FILE()), { recursive: true });
  writeFileSync(`${FILE()}.tmp`, JSON.stringify(next));
  renameSync(`${FILE()}.tmp`, FILE());
  all = next;
}

/** What's hidden from an account ({ name, admin }). */
export function hiddenFrom(user) {
  const groups = load();
  const group = user && !user.admin && Object.keys(groups).length ? listUsers().find((u) => u.name === user.name)?.circle : undefined;
  const map = groups[group] ?? {};
  return { pkgs: new Set(Object.keys(map)), sources: new Set(Object.values(map).flat()) };
}

export const hiddenIn = (group) => Object.keys(load()[group] ?? {});

/** `pkgs`: all that's hidden from the group from now on; `installed`: the extensions, with their sources. */
export function setHidden(group, pkgs, installed) {
  const had = load()[group] ?? {};
  const map = {};
  for (const pkg of pkgs) {
    const ids = installed.find((e) => e.pkg === pkg)?.sources?.map((s) => String(s.id)) ?? had[pkg];
    if (!ids) throw new UserError("One of the extensions isn't installed anymore");
    map[pkg] = ids;
  }
  const { [group]: _, ...others } = load();
  save(pkgs.length ? { ...others, [group]: map } : others);
}

/** An update can bring a hidden extension more sources. */
export function keepHidden(extensions) {
  const next = structuredClone(load());
  if (Object.values(next).filter((map) => addSources(map, extensions)).length) save(next);
}
