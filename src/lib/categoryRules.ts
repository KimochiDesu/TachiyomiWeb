// Which series fit a category that fills itself (lib/smartCategories.ts applies it).
import type { Category, CategoryRule, Manga } from '../db';

const fold = (g: string) => g.trim().toLowerCase();

export const hasRule = (r: CategoryRule | null | undefined): r is CategoryRule => !!r && (!!r.genres?.length || !!r.not?.length || r.status !== undefined);

/** Any of the genres, none of the ones left out, and the status. */
export function fits(rule: CategoryRule, s: { genres: string[]; status: number; custom?: { genres?: string[]; status?: number } }) {
  const has = new Set((s.custom?.genres ?? s.genres ?? []).map(fold));
  if (rule.genres?.length && !rule.genres.some((g) => has.has(fold(g)))) return false;
  if (rule.not?.some((g) => has.has(fold(g)))) return false;
  return rule.status === undefined || (s.custom?.status ?? s.status) === rule.status;
}

/** The categories a series should have: its own choices, with the smart ones as their rules say; null when nothing changes. */
export function sorted(series: Pick<Manga, 'genres' | 'status' | 'categories' | 'custom'>, smart: Pick<Category, 'id' | 'rule'>[]): number[] | null {
  const have = series.categories ?? [];
  const right = new Set(have);
  for (const c of smart) {
    if (fits(c.rule!, series)) right.add(c.id!);
    else right.delete(c.id!);
  }
  return right.size === have.length && have.every((c) => right.has(c)) ? null : [...right];
}
