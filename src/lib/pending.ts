export type TableName = 'manga' | 'chapters' | 'history' | 'categories' | 'savedSearches' | 'feed' | 'anime' | 'episodes' | 'animeHistory' | 'animeCategories' | 'pageMarks';

/** A change waiting to be sent (see sync.ts). */
export interface Pending {
  t: TableName;
  id: string | number;
  op: 'put' | 'del';
  fields: string[] | 'all';
  ts: number;
}

/** Two tabs' waiting changes to the same record: the fields of both, or the newer one when either deletes it. */
export function mergePending(a: Pending, b: Pending): Pending {
  const newer = b.ts > a.ts ? b : a;
  if (a.op === 'del' || b.op === 'del') return newer;
  return { ...newer, fields: a.fields === 'all' || b.fields === 'all' ? 'all' : [...new Set([...a.fields, ...b.fields])] };
}
