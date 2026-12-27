import { isNovelSource } from '../lib/novels';
import { repoSource } from '../lib/repos';
import { getSettings } from '../settings';
import { localSource } from './local';
import { runnerSource, runnerSources } from './runner';
import type { Extension, Source } from './types';
import { sourceShown } from '../lib/nsfw';

/** Extensions built into the web app. None: every source comes from an extension repo, run on the server. */
export const EXTENSIONS: Extension[] = [];

const allSources = new Map<string, Source>();
for (const ext of EXTENSIONS) for (const s of ext.createSources()) allSources.set(s.id, s);
allSources.set(localSource.id, localSource);

/** Any installed source (regardless of language filter). Server-run extensions win over built-in ones with the same id. */
export function getSource(id: string): Source | undefined {
  const r = runnerSource(id);
  if (r) return r;
  const s = allSources.get(id);
  if (!s) return undefined;
  if (s.isLocal) return s;
  return getSettings().installedExtensions.includes(s.extensionId) ? s : undefined;
}

/** Sources shown in Browse: installed extensions, enabled languages. Manga ones, or the novel ones. */
export function getEnabledSources(novels = false): Source[] {
  const st = getSettings();
  const out: Source[] = [];
  const seen = new Set<string>();
  for (const s of runnerSources()) {
    if (isNovelSource(s.id) !== novels) continue;
    if (!st.enabledLanguages.includes(s.lang) && s.lang !== 'all') continue;
    if ((s.nsfw && !st.showNsfwExtensions) || !sourceShown(s.id)) continue;
    seen.add(s.id);
    out.push(s);
  }
  if (novels) return out;
  for (const s of allSources.values()) {
    if (s.isLocal || seen.has(s.id)) continue;
    if (!st.installedExtensions.includes(s.extensionId)) continue;
    if (!st.enabledLanguages.includes(s.lang)) continue;
    out.push(s);
  }
  out.push(localSource);
  return out;
}

export function sourceName(id: string): string {
  const s: Source | undefined = runnerSource(id) ?? allSources.get(id);
  if (!s) {
    const r = repoSource(id);
    return r ? `${r.name} (${r.lang.toUpperCase()}) · not installed` : `Source not installed (${id})`;
  }
  if (s.isLocal) return s.name;
  return `${s.name} (${s.lang.toUpperCase()})`;
}

export function knownSource(id: string) {
  return runnerSource(id) ?? allSources.get(id);
}

export { localSource };
