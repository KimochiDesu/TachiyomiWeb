export const mangaPath = (id: string) => `/manga/${encodeURIComponent(id)}`;
export const recommendationsPath = (id: string) => `/manga/${encodeURIComponent(id)}/recommendations`;
export const readerPath = (chapterId: string) => `/reader/${encodeURIComponent(chapterId)}`;
export const sourcePath = (sourceId: string, opts: { q?: string; mode?: 'popular' | 'latest'; saved?: number } = {}) => {
  const p = new URLSearchParams();
  if (opts.q) p.set('q', opts.q);
  if (opts.mode) p.set('mode', opts.mode);
  if (opts.saved !== undefined) p.set('saved', String(opts.saved));
  const s = p.toString();
  return `/browse/source/${encodeURIComponent(sourceId)}${s ? `?${s}` : ''}`;
};
export const globalSearchPath = (q: string, novels = false) => `/browse/global?q=${encodeURIComponent(q)}${novels ? '&kind=novel' : ''}`;
