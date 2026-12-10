import { MangaStatus } from '../db';
import { fetchJson } from '../lib/net';
import { getSettings } from '../settings';
import type { Extension, Filter, FilterValues, MangasPage, SChapter, SManga, Source } from './types';

const API = 'https://api.mangadex.org';
const WEB = 'https://mangadex.org';
const COVERS = 'https://uploads.mangadex.org/covers';
const PAGE_SIZE = 20;

/** Tachiyomi language code -> [source id, MangaDex API language code, display name].
 * The ids equal the ones the Android MangaDex extension generates, so backups restore here. */
const LANGS: Record<string, [string, string, string]> = {
  en: ['2499283573021220255', 'en', 'English'],
  es: ['6400665728063187402', 'es', 'Español'],
  'es-419': ['4938773340256184018', 'es-la', 'Español (Latinoamérica)'],
  fr: ['4505830566611664829', 'fr', 'Français'],
  'pt-BR': ['2655149515337070132', 'pt-br', 'Português (Brasil)'],
  pt: ['5189216366882819742', 'pt', 'Português'],
  id: ['3807502156582598786', 'id', 'Bahasa Indonesia'],
  it: ['1952071260038453057', 'it', 'Italiano'],
  de: ['5098537545549490547', 'de', 'Deutsch'],
  ru: ['2098905203823335614', 'ru', 'Русский'],
  pl: ['8033579885162383068', 'pl', 'Polski'],
  tr: ['3846770256925560569', 'tr', 'Türkçe'],
  vi: ['9194073792736219759', 'vi', 'Tiếng Việt'],
  th: ['1713554459881080228', 'th', 'ไทย'],
  ja: ['1411768577036936240', 'ja', '日本語'],
  ko: ['3285208643537017688', 'ko', '한국어'],
  'zh-Hans': ['5148895169070562838', 'zh', '简体中文'],
  'zh-Hant': ['1493666528525752601', 'zh-hk', '繁體中文'],
  ar: ['3339599426223341161', 'ar', 'العربية'],
  uk: ['5779037855201976894', 'uk', 'Українська'],
};

export const LANGUAGE_NAMES: Record<string, string> = {
  all: 'All',
  other: 'Other',
  ...Object.fromEntries(Object.entries(LANGS).map(([k, v]) => [k, v[2]])),
};

const STATUS: Record<string, MangaStatus> = {
  ongoing: MangaStatus.Ongoing,
  completed: MangaStatus.Completed,
  hiatus: MangaStatus.OnHiatus,
  cancelled: MangaStatus.Cancelled,
};

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function contentRatings(): string[] {
  const r = getSettings().mangadexContentRating;
  return r.length ? r : ['safe'];
}

function pickLocalized(obj: Record<string, string> | undefined, lang: string): string | undefined {
  if (!obj) return undefined;
  return obj[lang] ?? obj.en ?? obj['ja-ro'] ?? Object.values(obj)[0];
}

function coverUrl(mangaUuid: string, rel: any[]): string | undefined {
  const fileName = rel?.find((r: any) => r.type === 'cover_art')?.attributes?.fileName;
  if (!fileName) return undefined;
  const q = getSettings().mangadexCoverQuality;
  return `${COVERS}/${mangaUuid}/${fileName}${q === 'original' ? '' : `.${q}.jpg`}`;
}

function parseManga(data: any, apiLang: string): SManga {
  const a = data.attributes;
  let title = a.title?.[apiLang];
  if (!title) {
    const alt = (a.altTitles as Record<string, string>[] | undefined)?.find((t) => t[apiLang]);
    title = alt?.[apiLang] ?? pickLocalized(a.title, apiLang) ?? 'Untitled';
  }
  const rel = data.relationships ?? [];
  const names = (type: string) =>
    [...new Set(rel.filter((r: any) => r.type === type).map((r: any) => r.attributes?.name).filter(Boolean))].join(', ') ||
    undefined;
  const genres: string[] = [
    ...(a.publicationDemographic ? [cap(a.publicationDemographic)] : []),
    ...(a.tags ?? []).map((t: any) => pickLocalized(t.attributes.name, 'en')).filter(Boolean),
    ...(a.contentRating && a.contentRating !== 'safe' ? [cap(a.contentRating)] : []),
  ];
  const desc = pickLocalized(a.description, apiLang);
  return {
    url: `/manga/${data.id}`,
    title,
    author: names('author'),
    artist: names('artist'),
    description: desc ? cleanDescription(desc) : undefined,
    genres,
    status: STATUS[a.status] ?? MangaStatus.Unknown,
    thumbnailUrl: coverUrl(data.id, rel),
  };
}

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function cleanDescription(d: string) {
  return d
    .replace(/\[(\/)?(b|i|u|s|spoiler|url[^\]]*)\]/gi, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

let tagCache: Promise<any[]> | null = null;
function getTags() {
  tagCache ??= fetchJson(`${API}/manga/tag`).then((r) => r.data);
  return tagCache;
}

class MangaDexSource implements Source {
  extensionId = 'mangadex';
  supportsLatest = true;
  name = 'MangaDex';
  homepage = WEB;
  constructor(public id: string, public lang: string, private apiLang: string) {}

  private baseParams(page: number) {
    const p = new URLSearchParams();
    p.set('limit', String(PAGE_SIZE));
    p.set('offset', String((page - 1) * PAGE_SIZE));
    p.append('includes[]', 'cover_art');
    p.append('availableTranslatedLanguage[]', this.apiLang);
    p.set('hasAvailableChapters', 'true');
    return p;
  }

  private async list(p: URLSearchParams, page: number): Promise<MangasPage> {
    const res = await fetchJson(`${API}/manga?${p}`);
    return {
      mangas: res.data.map((d: any) => parseManga(d, this.apiLang)),
      hasNextPage: page * PAGE_SIZE < Math.min(res.total, 10000),
    };
  }

  getPopular(page: number) {
    const p = this.baseParams(page);
    p.set('order[followedCount]', 'desc');
    contentRatings().forEach((r) => p.append('contentRating[]', r));
    return this.list(p, page);
  }

  getLatest(page: number) {
    const p = this.baseParams(page);
    p.set('order[latestUploadedChapter]', 'desc');
    contentRatings().forEach((r) => p.append('contentRating[]', r));
    return this.list(p, page);
  }

  async search(page: number, query: string, filters: FilterValues): Promise<MangasPage> {
    const q = query.trim();
    // Deep links: "id:<uuid>" or a mangadex.org url opens that entry.
    const idMatch = q.match(UUID);
    if (idMatch && (q.startsWith('id:') || q.includes('mangadex.org/title/') || q === idMatch[0])) {
      if (page > 1) return { mangas: [], hasNextPage: false };
      return { mangas: [await this.getMangaDetails(`/manga/${idMatch[0]}`)], hasNextPage: false };
    }
    const p = this.baseParams(page);
    if (q) p.set('title', q);
    const sort = filters.sort ?? { value: q ? 'relevance' : 'followedCount', desc: true };
    p.set(`order[${sort.value}]`, sort.desc ? 'desc' : 'asc');
    const ratings: string[] = filters.contentRating ?? contentRatings();
    (ratings.length ? ratings : contentRatings()).forEach((r) => p.append('contentRating[]', r));
    (filters.status ?? []).forEach((s: string) => p.append('status[]', s));
    (filters.demographic ?? []).forEach((s: string) => p.append('publicationDemographic[]', s));
    (filters.originalLanguage ?? []).forEach((s: string) => p.append('originalLanguage[]', s));
    for (const [tag, state] of Object.entries((filters.tags ?? {}) as Record<string, number>)) {
      if (state === 1) p.append('includedTags[]', tag);
      if (state === 2) p.append('excludedTags[]', tag);
    }
    if (filters.tagMode) p.set('includedTagsMode', filters.tagMode);
    return this.list(p, page);
  }

  async getFilters(): Promise<Filter[]> {
    let tags: any[] = [];
    try {
      tags = await getTags();
    } catch {}
    const groups: Record<string, string> = {};
    const options = tags
      .map((t) => ({ value: t.id, label: pickLocalized(t.attributes.name, 'en') ?? t.id, group: t.attributes.group }))
      .sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
    options.forEach((o) => (groups[o.value] = cap(o.group)));
    return [
      {
        type: 'sort',
        key: 'sort',
        name: 'Sort',
        options: [
          { value: 'relevance', label: 'Best match' },
          { value: 'followedCount', label: 'Popularity' },
          { value: 'latestUploadedChapter', label: 'Latest upload' },
          { value: 'updatedAt', label: 'Updated' },
          { value: 'createdAt', label: 'Recently added' },
          { value: 'rating', label: 'Rating' },
          { value: 'title', label: 'Title' },
          { value: 'year', label: 'Year' },
        ],
        default: { value: 'followedCount', desc: true },
      },
      {
        type: 'check',
        key: 'contentRating',
        name: 'Content rating',
        options: [
          { value: 'safe', label: 'Safe' },
          { value: 'suggestive', label: 'Suggestive' },
          { value: 'erotica', label: 'Erotica' },
          { value: 'pornographic', label: 'Pornographic' },
        ],
        default: contentRatings(),
      },
      {
        type: 'check',
        key: 'status',
        name: 'Status',
        options: [
          { value: 'ongoing', label: 'Ongoing' },
          { value: 'completed', label: 'Completed' },
          { value: 'hiatus', label: 'Hiatus' },
          { value: 'cancelled', label: 'Cancelled' },
        ],
      },
      {
        type: 'check',
        key: 'demographic',
        name: 'Publication demographic',
        options: [
          { value: 'shounen', label: 'Shounen' },
          { value: 'shoujo', label: 'Shoujo' },
          { value: 'seinen', label: 'Seinen' },
          { value: 'josei', label: 'Josei' },
          { value: 'none', label: 'None' },
        ],
      },
      {
        type: 'check',
        key: 'originalLanguage',
        name: 'Original language',
        options: [
          { value: 'ja', label: 'Japanese (Manga)' },
          { value: 'ko', label: 'Korean (Manhwa)' },
          { value: 'zh', label: 'Chinese (Manhua)' },
          { value: 'en', label: 'English' },
        ],
      },
      {
        type: 'select',
        key: 'tagMode',
        name: 'Included tags mode',
        options: [
          { value: 'AND', label: 'And' },
          { value: 'OR', label: 'Or' },
        ],
        default: 'AND',
      },
      { type: 'tristate', key: 'tags', name: 'Tags', options, groups },
    ];
  }

  async getMangaDetails(url: string): Promise<SManga> {
    const id = url.match(UUID)?.[0];
    if (!id) throw new Error('Invalid MangaDex url');
    const p = new URLSearchParams();
    ['cover_art', 'author', 'artist'].forEach((i) => p.append('includes[]', i));
    const res = await fetchJson(`${API}/manga/${id}?${p}`);
    return parseManga(res.data, this.apiLang);
  }

  async getChapterList(url: string): Promise<SChapter[]> {
    const id = url.match(UUID)?.[0];
    if (!id) throw new Error('Invalid MangaDex url');
    const out: SChapter[] = [];
    let offset = 0;
    let total = 1;
    while (offset < total && offset < 10000) {
      const p = new URLSearchParams();
      p.set('limit', '500');
      p.set('offset', String(offset));
      p.append('translatedLanguage[]', this.apiLang);
      p.append('includes[]', 'scanlation_group');
      p.append('includes[]', 'user');
      p.set('order[volume]', 'desc');
      p.set('order[chapter]', 'desc');
      p.set('includeFuturePublishAt', '0');
      ['safe', 'suggestive', 'erotica', 'pornographic'].forEach((r) => p.append('contentRating[]', r));
      const res = await fetchJson(`${API}/manga/${id}/feed?${p}`);
      total = res.total;
      offset += res.limit;
      for (const c of res.data) {
        const a = c.attributes;
        if (a.externalUrl && !a.pages) continue; // hosted elsewhere, can't be read here
        const parts: string[] = [];
        if (a.volume) parts.push(`Vol.${a.volume}`);
        if (a.chapter) parts.push(`Ch.${a.chapter}`);
        let name = parts.join(' ');
        if (a.title) name = name ? `${name} - ${a.title}` : a.title;
        if (!name) name = 'Oneshot';
        const groups = c.relationships
          .filter((r: any) => r.type === 'scanlation_group')
          .map((r: any) => r.attributes?.name)
          .filter(Boolean);
        const uploader = c.relationships.find((r: any) => r.type === 'user')?.attributes?.username;
        out.push({
          url: `/chapter/${c.id}`,
          name,
          scanlator: groups.length ? groups.join(' & ') : uploader ? `Uploaded by ${uploader}` : undefined,
          chapterNumber: a.chapter ? parseFloat(a.chapter) : -1,
          dateUpload: Date.parse(a.publishAt) || 0,
        });
      }
      if (!res.data.length) break;
    }
    return out;
  }

  async getPageList(chapterUrl: string): Promise<string[]> {
    const id = chapterUrl.match(UUID)?.[0];
    if (!id) throw new Error('Invalid MangaDex chapter url');
    const res = await fetchJson(`${API}/at-home/server/${id}`);
    const saver = getSettings().mangadexDataSaver;
    const files: string[] = saver ? res.chapter.dataSaver : res.chapter.data;
    return files.map((f) => `${res.baseUrl}/${saver ? 'data-saver' : 'data'}/${res.chapter.hash}/${f}`);
  }

  getMangaWebUrl(url: string) {
    const id = url.match(UUID)?.[0];
    return id ? `${WEB}/title/${id}` : undefined;
  }

  getChapterWebUrl(url: string) {
    const id = url.match(UUID)?.[0];
    return id ? `${WEB}/chapter/${id}` : undefined;
  }
}

export const mangadexExtension: Extension = {
  id: 'mangadex',
  name: 'MangaDex',
  version: '1.4.0',
  description: 'Community-driven, scanlator-friendly manga site. Covers, chapters, filters and tags.',
  langs: Object.keys(LANGS),
  nsfw: false,
  iconText: 'MD',
  iconColor: '#FF6740',
  hasSettings: true,
  createSources: () => Object.entries(LANGS).map(([lang, [id, apiLang]]) => new MangaDexSource(id, lang, apiLang)),
};
