import { usualKey } from '../lib/keys';
import { useLiveQuery } from 'dexie-react-hooks';
import { forwardRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Icon, IconButton, RadioRow, Sheet, Spinner, Switch, Tabs } from '../components/ui';
import { db, displayTitle, pageId, type Chapter, type Manga, type ReadingMode } from '../db';
import { withoutDuplicates } from '../lib/chapterVersions';
import { enqueueDownloads, getChapterPages } from '../lib/downloads';
import { openedHere } from '../lib/goOn';
import { ChapterTalk } from '../components/ChapterTalk';
import { useImageSrc } from '../lib/images';
import { getMangaChapters, markChapters, readingOrder, refreshManga } from '../lib/library';
import { mangaPath, readerPath } from '../lib/routes';
import { scheduleSync } from '../lib/sync';
import { errorMessage, toast } from '../lib/store';
import { getSettings, setSettings, useSettings, type ReaderBg, type ScaleType, type Settings, type TapLayout } from '../settings';
import { getSource } from '../sources';
import { backTo } from '../lib/navHistory';
import { SwitchSourceDialog } from '../components/SwitchSource';
import { switchManga } from '../lib/switchSource';
import { chapterNumberText } from '../lib/format';
import { addPageMark, cropCopy, cropCss, findBorders } from '../lib/pageImage';
import { PageGrid } from '../components/PageGrid';
import { CaughtUp, ChapterListDialog } from '../components/ReaderExtras';
import { chapterLeftText, paceOf } from '../lib/timeLeft';
import { PageSheet } from '../components/PageSheet';
import './reader.css';

type Mode = Exclude<ReadingMode, 'default'>;
type Zone = 'prev' | 'next' | 'menu';

const MODE_LABEL: Record<ReadingMode, string> = {
  default: 'Default',
  ltr: 'Paged (left to right)',
  rtl: 'Paged (right to left)',
  vertical: 'Paged (vertical)',
  webtoon: 'Webtoon',
  continuous: 'Continuous vertical',
};
const MODE_ICON: Record<Mode, string> = {
  ltr: 'arrow_forward',
  rtl: 'arrow_back',
  vertical: 'arrow_downward',
  webtoon: 'view_day',
  continuous: 'view_agenda',
};

function zoneFor(layout: TapLayout, x: number, y: number): Zone {
  // x, y are 0..1 within the viewport
  const col = x < 1 / 3 ? 0 : x < 2 / 3 ? 1 : 2;
  const row = y < 1 / 3 ? 0 : y < 2 / 3 ? 1 : 2;
  switch (layout) {
    case 'disabled':
      return 'menu';
    case 'kindle':
      if (row === 0) return 'menu';
      return col === 0 ? 'prev' : 'next';
    case 'edge':
      if (col !== 1) return 'next';
      return row === 2 ? 'prev' : 'menu';
    case 'rightleft':
      if (col === 1 && row === 1) return 'menu';
      return x < 0.5 ? 'prev' : 'next';
    default:
      // L shaped
      if (col === 0) return 'prev';
      if (col === 2) return 'next';
      if (row === 0) return 'prev';
      if (row === 2) return 'next';
      return 'menu';
  }
}

/** Fetch the entry's chapter list again and find this chapter in it: by link, else by number. */
async function refreshChapterFor(m: Manga, ch: Chapter): Promise<Chapter | undefined> {
  const owner = ch.mangaId === m.id ? m : await db.manga.get(ch.mangaId);
  if (!owner || !getSource(owner.sourceId)) return undefined;
  await refreshManga(owner, { details: false });
  const same = await db.chapters.get(ch.id);
  if (same) return same;
  if (ch.chapterNumber < 0) return undefined;
  const list = await db.chapters.where('mangaId').equals(owner.id).toArray();
  const twins = list.filter((c) => c.chapterNumber === ch.chapterNumber);
  return twins.find((c) => (c.scanlator ?? '') === (ch.scanlator ?? '')) ?? twins[0];
}

export default function Reader() {
  const { chapterId = '' } = useParams();
  const nav = useNavigate();
  const st = useSettings();
  const [manga, setManga] = useState<Manga>();
  const [chapterList, setChapterList] = useState(false);
  // double pages begin with the first page beside the second, for chapters without a cover
  const [shift, setShift] = useState(false);
  const [chapter, setChapter] = useState<Chapter>();
  const [order, setOrder] = useState<Chapter[]>([]);
  const [pages, setPages] = useState<string[] | null>(null);
  const [error, setError] = useState<string>();
  const [switching, setSwitching] = useState(false);
  const [page, setPage] = useState(0); // index into pages; pages.length = "next chapter" transition
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [pageSheet, setPageSheet] = useState(false);
  const [grid, setGrid] = useState(false);
  const [auto, setAuto] = useState(false); // auto-scroll
  // opened at a bookmarked page (?page=): looking at it doesn't change how far you've read
  const looking = useRef(-1);
  // 1 = the scale type's size; paged modes zoom in only, webtoon modes also out (narrower column)
  const [zoom, setZoomLevel] = useState(1);
  const [zoomHint, setZoomHint] = useState(false);
  const zoomHintTimer = useRef<number>();
  const [startAtEnd, setStartAtEnd] = useState(false);
  const openedAt = useRef(Date.now());
  // webtoon modes: the chapters joined one after another, as in the app; resetKey changes on a full load
  const [segments, setSegments] = useState<Segment[]>([]);
  const segmentsRef = useRef<Segment[]>([]);
  segmentsRef.current = segments;
  const [resetKey, setResetKey] = useState(0);
  const pagedRef = useRef(false);

  // ---- load chapter ----
  useEffect(() => {
    let alive = true;
    setError(undefined);
    openedHere(chapterId);
    // a chapter already joined below the one before it: just make it the current one
    const joined = pagedRef.current ? undefined : segmentsRef.current.find((x) => x.chapter.id === chapterId);
    if (joined) {
      setChapter(joined.chapter);
      setPages(joined.pages);
      openedAt.current = Date.now();
      recordHistory(joined.chapter);
      return;
    }
    setPages(null);
    setSegments([]);
    (async () => {
      const ch = await db.chapters.get(chapterId);
      if (!ch) throw new Error('Chapter not found');
      // a merged chapter belongs to its own entry, but navigation follows the library entry it's merged into
      let m = await db.manga.get(ch.mangaId);
      const parent = await db.manga.filter((x) => !!x.merged?.includes(ch.mangaId)).first();
      if (parent) m = parent;
      if (!m) throw new Error('Entry not found');
      const list = readingOrder(m, await getMangaChapters(m));
      if (!alive) return;
      setManga(m);
      setZoomLevel(savedZoom(m.id));
      setShift(localStorage.getItem(SHIFT_KEY + m.id) === '1');
      setChapter(ch);
      setOrder(list);
      let p: string[];
      try {
        p = await getChapterPages(m, ch);
      } catch (e) {
        // the source may have moved its chapters to new links ("Refresh Chapter List"): fetch the list again
        // and open the same chapter under its new link
        const fresh = await refreshChapterFor(m, ch).catch(() => undefined);
        if (!alive) return;
        if (fresh && fresh.id !== ch.id) return void nav(readerPath(fresh.id), { replace: true });
        if (!fresh) throw e;
        p = await getChapterPages(m, fresh);
      }
      if (!alive) return;
      if (!p.length) throw new Error('This chapter has no pages');
      setPages(p);
      setSegments([{ chapter: ch, pages: p }]);
      setResetKey((k) => k + 1);
      const asked = Number(new URLSearchParams(location.search).get('page'));
      looking.current = asked >= 1 ? Math.min(asked, p.length) - 1 : -1;
      const start = looking.current >= 0 ? looking.current : startAtEnd ? p.length - 1 : ch.read ? 0 : Math.min(ch.lastPageRead, p.length - 1);
      setStartAtEnd(false);
      setPage(start);
      openedAt.current = Date.now();
      await recordHistory(ch);
    })().catch((e) => alive && setError(errorMessage(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterId]);

  async function recordHistory(ch: Chapter) {
    if (st.incognito) return;
    const prev = await db.history.get(ch.id);
    await db.history.put({ chapterId: ch.id, mangaId: ch.mangaId, lastRead: Date.now(), timeRead: prev?.timeRead ?? 0 });
  }

  // ---- reading time ----
  useEffect(() => {
    const flush = () => {
      if (st.incognito || !chapterId) return;
      const elapsed = Date.now() - openedAt.current;
      openedAt.current = Date.now();
      if (elapsed > 1000 && elapsed < 6 * 3600e3)
        db.history.get(chapterId).then((h) => h && db.history.update(chapterId, { timeRead: h.timeRead + elapsed, lastRead: Date.now() }));
    };
    const vis = () => (document.hidden ? flush() : (openedAt.current = Date.now()));
    document.addEventListener('visibilitychange', vis);
    return () => {
      document.removeEventListener('visibilitychange', vis);
      flush();
    };
  }, [chapterId, st.incognito]);

  // ---- keep screen on ----
  useEffect(() => {
    if ((!st.keepScreenOn && !auto) || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    const req = () => navigator.wakeLock.request('screen').then((l) => (lock = l)).catch(() => {});
    req();
    const vis = () => !document.hidden && req();
    document.addEventListener('visibilitychange', vis);
    return () => {
      document.removeEventListener('visibilitychange', vis);
      lock?.release().catch(() => {});
    };
  }, [st.keepScreenOn, auto]);

  const mode: Mode = manga?.readingMode && manga.readingMode !== 'default' ? manga.readingMode : st.readingMode;
  const paged = mode === 'ltr' || mode === 'rtl' || mode === 'vertical';
  pagedRef.current = paged;
  const neighbour = (c: Chapter | undefined, dir: 1 | -1) => {
    // other scanlators' versions of a chapter are passed over
    const list = c && st.skipDuplicates ? withoutDuplicates(order, c) : order;
    const i0 = c ? list.findIndex((x) => x.id === c.id) : -1;
    if (i0 < 0) return undefined;
    for (let i = i0 + dir; i >= 0 && i < list.length; i += dir) {
      if (!st.skipRead || !list[i].read || dir === -1) return list[i];
    }
    return undefined;
  };
  const nextCh = neighbour(chapter, 1);
  const prevCh = neighbour(chapter, -1);

  // ---- the next chapters on this device ----
  const loaded = !!pages;
  useEffect(() => {
    if (!st.keepAhead || !loaded || !chapter) return;
    const list = st.skipDuplicates ? withoutDuplicates(order, chapter) : order;
    const i = list.findIndex((c) => c.id === chapter.id);
    if (i >= 0) enqueueDownloads(list.slice(i + 1).filter((c) => !c.read).slice(0, st.keepAhead)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter?.id, loaded, st.keepAhead]);

  // ---- the connection is back: a chapter that couldn't load tries again (pages do so themselves) ----
  useEffect(() => {
    if (!error) return;
    const again = () => nav(0);
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [error, nav]);

  // ---- progress saving ----
  const saveTimer = useRef<number>();
  useEffect(() => {
    if (!chapter || !pages || st.incognito) return;
    if (page === looking.current) return;
    looking.current = -1;
    // the last two pages side by side: both have been seen
    const p = spreadOf(page) >= spreads.length - 1 ? pages.length - 1 : page;
    clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(async () => {
      await db.chapters.update(chapter.id, { lastPageRead: p });
      if (p >= pages.length - 1 && !chapter.read) {
        await markChapters([chapter.id], { read: true });
        setChapter((c) => (c ? { ...c, read: true } : c));
        scheduleSync(); // at once: the page is often closed right after the last page
      }
    }, 300);
    return () => clearTimeout(saveTimer.current);
  }, [page, chapter, pages, st.incognito]);

  const goChapter = useCallback(
    (c: Chapter | undefined, atEnd = false) => {
      if (!c) return toast(atEnd ? 'There is no previous chapter' : 'There is no next chapter');
      const joined = !pagedRef.current && segmentsRef.current.find((x) => x.chapter.id === c.id);
      if (joined) {
        // already shown in the joined view: scroll there
        const p = atEnd ? joined.pages.length - 1 : 0;
        setPage(p);
        document.getElementById(`wt-page-${c.id}-${p}`)?.scrollIntoView();
      } else setStartAtEnd(atEnd);
      nav(readerPath(c.id), { replace: true });
    },
    [nav],
  );

  // ---- spreads for double page mode ----
  const [wide, setWide] = useState(() => window.innerWidth > window.innerHeight && window.innerWidth >= 900);
  useEffect(() => {
    const r = () => setWide(window.innerWidth > window.innerHeight && window.innerWidth >= 900);
    window.addEventListener('resize', r);
    return () => window.removeEventListener('resize', r);
  }, []);
  const spreads = useMemo(() => {
    if (!pages) return [];
    if (!(st.doublePages && wide && mode !== 'vertical')) return pages.map((_, i) => [i]);
    const out: number[][] = shift ? [] : [[0]];
    for (let i = shift ? 0 : 1; i < pages.length; i += 2) out.push(i + 1 < pages.length ? [i, i + 1] : [i]);
    return out;
  }, [pages, st.doublePages, wide, mode, shift]);
  const spreadOf = (p: number) => {
    const s = spreads.findIndex((sp) => sp.includes(p));
    return s === -1 ? spreads.length : s;
  };

  const step = useCallback(
    (dir: 1 | -1) => {
      if (!pages) return;
      if (page >= pages.length) {
        // on the "next chapter" transition
        if (dir === 1) goChapter(nextCh);
        else setPage(pages.length - 1);
        return;
      }
      const s = spreadOf(page);
      if (dir === 1) {
        if (s + 1 >= spreads.length) setPage(pages.length);
        else setPage(spreads[s + 1][0]);
      } else {
        if (s === 0) goChapter(prevCh, true);
        else setPage(spreads[s - 1][0]);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pages, page, spreads, nextCh, prevCh, goChapter],
  );

  // ---- zoom ----
  const setZoom = useCallback(
    (next: number | ((z: number) => number)) => {
      setZoomLevel((z) => {
        const raw = typeof next === 'function' ? next(z) : next;
        const v = Math.round(Math.min(paged ? 4 : 3, Math.max(paged ? 1 : 0.4, raw)) * 100) / 100;
        if (v !== z && !paged) {
          // keep the same spot of the chapter on screen while the column changes size
          const el = document.scrollingElement!;
          const frac = (el.scrollTop + window.innerHeight / 2) / el.scrollHeight;
          requestAnimationFrame(() => requestAnimationFrame(() => (el.scrollTop = frac * el.scrollHeight - window.innerHeight / 2)));
        }
        if (manga) localStorage.setItem(ZOOM_KEY + manga.id, String(v));
        return v;
      });
      setZoomHint(true);
      clearTimeout(zoomHintTimer.current);
      zoomHintTimer.current = window.setTimeout(() => setZoomHint(false), 1000);
    },
    [paged, manga],
  );
  // Ctrl + wheel (and trackpad pinch, which browsers report the same way) zooms the pages, not the site
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || sheet) return;
      e.preventDefault();
      setZoom((z) => z * Math.exp(-e.deltaY * 0.002));
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, [setZoom, sheet]);

  // ---- joined chapters (webtoon modes) ----
  const lastSeg = segments[segments.length - 1];
  const tailNext = neighbour(lastSeg?.chapter, 1);
  const headPrev = neighbour(segments[0]?.chapter, -1);
  const joining = useRef<string>();
  useEffect(() => {
    if (paged || !manga || !pages || !chapter || !tailNext || !lastSeg || lastSeg.chapter.id !== chapter.id) return;
    if (page < pages.length - 4 || joining.current === tailNext.id) return;
    joining.current = tailNext.id;
    getChapterPages(manga, tailNext)
      .then((p) => {
        if (!p.length || segmentsRef.current[segmentsRef.current.length - 1]?.chapter.id !== lastSeg.chapter.id) return;
        setSegments((s) => [...s, { chapter: tailNext, pages: p }]);
      })
      .catch(() => {}); // the "Next chapter" button stays as before
  }, [paged, manga, pages, chapter, page, tailNext, lastSeg]);

  const onWebtoonPage = useCallback(
    (id: string, p: number) => {
      const cur = chapter;
      if (!cur || id === cur.id) return setPage(p);
      const segs = segmentsRef.current;
      const from = segs.findIndex((x) => x.chapter.id === cur.id);
      const to = segs.findIndex((x) => x.chapter.id === id);
      if (to < 0) return;
      // scrolled past the end of a chapter into the next one: that one is read
      if (to > from && from >= 0 && !st.incognito) {
        const done = segs[from];
        db.chapters.update(done.chapter.id, { lastPageRead: done.pages.length - 1 });
        if (!done.chapter.read) markChapters([done.chapter.id], { read: true }).then(() => scheduleSync());
      }
      setPage(p);
      nav(readerPath(id), { replace: true });
    },
    [chapter, nav, st.incognito],
  );

  // ---- auto-scroll ----
  // webtoon modes move steadily; paged ones turn the page every few seconds
  const canGoOn = !!(paged ? nextCh : tailNext);
  useEffect(() => {
    if (!auto || !pages || menu || sheet || pageSheet) return;
    if (paged) {
      if (page >= pages.length && !canGoOn) return setAuto(false);
      const t = window.setTimeout(() => step(1), (22 - 2 * st.autoScrollSpeed) * 1000);
      return () => clearTimeout(t);
    }
    const el = document.scrollingElement!;
    let last = performance.now();
    let part = 0; // browsers scroll by whole pixels
    let frame = requestAnimationFrame(function move(now) {
      // after a hidden tab or a slow frame, no jump
      part += (Math.min(now - last, 100) / 1000) * window.innerHeight * 0.02 * st.autoScrollSpeed;
      last = now;
      const px = Math.floor(part);
      if (px) {
        part -= px;
        el.scrollTop += px;
        if (!canGoOn && el.scrollTop + window.innerHeight >= el.scrollHeight - 2) return setAuto(false);
      }
      frame = requestAnimationFrame(move);
    });
    return () => cancelAnimationFrame(frame);
  }, [auto, pages, menu, sheet, pageSheet, paged, page, step, canGoOn, st.autoScrollSpeed]);
  const toggleAuto = useCallback(() => {
    setMenu(false);
    setAuto((a) => {
      toast(a ? 'Auto-scroll stopped' : 'Auto-scroll on: tap the page to stop');
      return !a;
    });
  }, []);

  // ---- time left in this chapter ----
  const pagePace = useLiveQuery(async () => {
    if (!manga || !st.readerTimeLeft) return 0;
    const recent = (await db.history.orderBy('lastRead').reverse().limit(200).toArray()).filter((h) => h.timeRead > 20_000);
    const read = await db.chapters.bulkGet(recent.map((h) => h.chapterId));
    // a chapter that was read keeps its last page's number: that's how long it is
    const each = recent.flatMap((h, i) => (read[i]?.read && read[i]!.lastPageRead > 0 ? [{ own: h.mangaId === manga.id, ms: h.timeRead / (read[i]!.lastPageRead + 1) }] : []));
    return paceOf(each.filter((x) => x.own).map((x) => x.ms), each.map((x) => x.ms));
  }, [manga?.id, chapterId, st.readerTimeLeft]);

  // ---- this page: bookmark, save, share ----
  const pageNow = Math.min(page, Math.max(0, (pages?.length ?? 0) - 1));
  const marked = useLiveQuery(async () => !!chapter && !!(await db.pageMarks.get(pageId(chapter.id, pageNow))), [chapter?.id, pageNow]);
  const marks = useLiveQuery(async () => (chapter ? new Set((await db.pageMarks.where('chapterId').equals(chapter.id).primaryKeys()).map((k) => Number(k.split('##').pop()))) : undefined), [chapter?.id]);
  const toggleMark = useCallback(
    async (i: number) => {
      if (!manga || !chapter || !pages?.[i]) return;
      const id = pageId(chapter.id, i);
      if (await db.pageMarks.get(id)) {
        await db.pageMarks.delete(id);
        toast('Page bookmark removed');
      } else {
        await addPageMark(manga, chapter, i, pages[i]);
        toast(`Page ${i + 1} bookmarked: see More → Page bookmarks`);
      }
    },
    [manga, chapter, pages],
  );

  // ---- keyboard ----
  const webtoonRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sheet || pageSheet || (e.target as HTMLElement)?.tagName === 'INPUT' || document.querySelector('.scrim')) return;
      const k = usualKey('reader', e.key, getSettings().keys);
      if (k === 'Escape' && auto) return setAuto(false);
      if (k === 'Escape') return menu ? setMenu(false) : backTo(nav, manga ? mangaPath(manga.id) : '/library');
      // browser shortcuts (Ctrl+P prints, Ctrl+N opens a window) stay the browser's
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === 'm' || k === 'Enter') return setMenu((v) => !v);
      if (k === 's') return toggleAuto();
      if (k === 'b') return void toggleMark(pageNow).catch((x) => toast(errorMessage(x)));
      if (k === 'n') return goChapter(nextCh);
      if (k === 'p') return goChapter(prevCh, true);
      if (k === '+' || k === '=') return setZoom((z) => z * 1.25);
      if (k === '-' || k === '_') return setZoom((z) => z / 1.25);
      if (k === '0') return setZoom(1);
      if (k === 'f') {
        (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
        return;
      }
      if (!paged) {
        const el = document.scrollingElement!;
        if (k === 'ArrowRight' || k === 'PageDown') (e.preventDefault(), el.scrollBy({ top: window.innerHeight * 0.85, behavior: 'smooth' }));
        if (k === 'ArrowLeft' || k === 'PageUp') (e.preventDefault(), el.scrollBy({ top: -window.innerHeight * 0.85, behavior: 'smooth' }));
        return;
      }
      const rtl = mode === 'rtl';
      if (k === 'ArrowRight') step(rtl ? -1 : 1);
      else if (k === 'ArrowLeft') step(rtl ? 1 : -1);
      else if (k === 'ArrowDown' || k === ' ' || k === 'PageDown') (e.preventDefault(), step(1));
      else if (k === 'ArrowUp' || k === 'PageUp') (e.preventDefault(), step(-1));
      else if (k === 'Home') setPage(0);
      else if (k === 'End' && pages) setPage(pages.length - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paged, mode, step, menu, sheet, pageSheet, auto, toggleAuto, toggleMark, pageNow, manga, nav, nextCh, prevCh, goChapter, pages, setZoom]);

  // ---- taps ----
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null);
  const onTap = (e: React.MouseEvent) => {
    if (auto) return toggleAuto();
    if (paged && zoom > 1) return;
    if (menu) return setMenu(false);
    const x = e.clientX / window.innerWidth;
    const y = e.clientY / window.innerHeight;
    let z = zoneFor(st.tapLayout, x, y);
    if (!paged) {
      if (st.tapLayout === 'disabled') return setMenu(true);
      const zz = y < 1 / 3 ? 'prev' : y > 2 / 3 ? 'next' : 'menu';
      if (zz === 'menu') return setMenu(true);
      document.scrollingElement!.scrollBy({ top: (zz === 'next' ? 1 : -1) * window.innerHeight * 0.75, behavior: 'smooth' });
      return;
    }
    if (z !== 'menu' && (mode === 'rtl') !== st.invertTap && st.tapLayout !== 'kindle' && st.tapLayout !== 'edge') z = z === 'prev' ? 'next' : 'prev';
    if (z === 'menu') setMenu(true);
    else step(z === 'next' ? 1 : -1);
  };

  const bg = bgColor(st.readerBg);
  const filter = `brightness(${st.brightness}%)${st.grayscale ? ' grayscale(1)' : ''}${st.invertColors ? ' invert(1)' : ''}`;
  const warm = st.warmth > 0 && (!st.warmAtNight || new Date().getHours() >= 20 || new Date().getHours() < 6);
  const jumpTo = (p: number) => {
    setPage(p);
    if (!paged && chapter) document.getElementById(`wt-page-${chapter.id}-${p}`)?.scrollIntoView();
  };
  const title = manga ? displayTitle(manga) : '';
  const total = pages?.length ?? 0;
  const shownPage = Math.min(page, Math.max(0, total - 1));
  const sourceUrl = chapter && manga ? getSource(chapter.mangaId.split('::')[0])?.getChapterWebUrl?.(chapter.url) : undefined;

  const setMode = (m: ReadingMode) => manga && db.manga.update(manga.id, { readingMode: m }).then(() => setManga({ ...manga, readingMode: m }));

  return (
    <div className="reader" style={{ background: bg, color: st.readerBg === 'white' ? '#000' : '#fff' }}>
      {/* multiplied with the pages: white turns to lamplight, black stays black */}
      {warm && <div className="warm-light" style={{ background: `rgb(255 ${255 - st.warmth * 0.55} ${255 - st.warmth * 1.45})` }} />}
      {error && (
        <div className="reader-center">
          <Icon name="error" style={{ fontSize: 48 }} />
          <p style={{ maxWidth: 420, textAlign: 'center' }}>{error}</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn tonal" onClick={() => nav(0)}>
              Retry
            </button>
            {sourceUrl && (
              <a className="btn outlined" href={sourceUrl} target="_blank" rel="noopener">
                Open in browser
              </a>
            )}
            {manga && (
              <button className="btn text" onClick={() => backTo(nav, mangaPath(manga.id))}>
                Chapters
              </button>
            )}
          </div>
          {manga && chapter && (
            <button className="btn filled" onClick={() => setSwitching(true)}>
              <Icon name="swap_horiz" /> Find on another source
            </button>
          )}
        </div>
      )}
      {switching && manga && chapter && (
        <SwitchSourceDialog
          kind="manga"
          series={manga}
          number={chapter.chapterNumber}
          label={chapter.chapterNumber >= 0 ? `Chapter ${chapterNumberText(chapter.chapterNumber)}` : chapter.name}
          reason={error}
          onClose={() => setSwitching(false)}
          onPick={async (alt, move) => {
            const r = await switchManga(manga, chapter, alt, move);
            setSwitching(false);
            if (move) toast(`Moved to ${alt.sourceName}`);
            if (r.chapterId) nav(readerPath(r.chapterId), { replace: true });
            else {
              toast(`${alt.sourceName} doesn't have this chapter: here are its chapters`, undefined, 6000);
              nav(mangaPath(r.seriesId), { replace: true });
            }
          }}
        />
      )}
      {!error && !pages && (
        <div className="reader-center">
          <Spinner />
        </div>
      )}

      {zoomHint && <div className="zoom-hint">{Math.round(zoom * 100)}%</div>}

      {pages && paged && (
        <div
          className={`pager scale-${st.scaleType}${zoom > 1 ? ' zoomed' : ''}`}
          style={{ filter, ['--zoom' as string]: zoom }}
          onClick={onTap}
          onDoubleClick={() => setZoom((z) => (z > 1 ? 1 : 2))}
          onPointerDown={(e) => (swipe.current = { x: e.clientX, y: e.clientY, t: Date.now() })}
          onPointerUp={(e) => {
            const s = swipe.current;
            swipe.current = null;
            if (!s || zoom > 1 || e.pointerType === 'mouse') return;
            const dx = e.clientX - s.x;
            const dy = e.clientY - s.y;
            if (Date.now() - s.t > 600) return;
            if (mode !== 'vertical' && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
              const forward = mode === 'rtl' ? dx > 0 : dx < 0;
              step(forward ? 1 : -1);
            } else if (mode === 'vertical' && Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(dx) * 1.5) step(dy < 0 ? 1 : -1);
          }}
        >
          {page >= total ? (
            <Transition current={chapter} next={nextCh} onGo={() => goChapter(nextCh)} manga={manga} />
          ) : (
            <div className={`spread${mode === 'rtl' ? ' rtl' : ''}`} key={`${chapterId}:${page}`}>
              {(spreads[spreadOf(page)] ?? [page]).map((i) => (
                <ReaderImage key={i} src={pages[i]} index={i} crop={st.cropBorders} double={(spreads[spreadOf(page)] ?? []).length > 1} />
              ))}
            </div>
          )}
          {/* preload upcoming pages */}
          <div style={{ display: 'none' }}>
            {pages.slice(page + 1, page + 1 + st.preloadPages).map((p) => (
              <Preload key={p} src={p} />
            ))}
          </div>
        </div>
      )}

      {pages && !paged && (
        <Webtoon
          ref={webtoonRef}
          segments={segments.length ? segments : chapter ? [{ chapter, pages }] : []}
          crop={st.cropBorders}
          gap={mode === 'continuous' || st.webtoonGap}
          padding={st.webtoonPadding}
          zoom={zoom}
          filter={filter}
          startPage={page}
          resetKey={resetKey}
          onPage={onWebtoonPage}
          onTap={onTap}
          manga={manga}
          next={tailNext}
          autoNext={st.autoNextChapter}
          onNext={() => goChapter(tailNext)}
          onPrev={headPrev ? () => goChapter(headPrev, true) : undefined}
        />
      )}

      {pages && st.showPageNumber && !menu && page < total && (
        <div className="page-number">
          {shownPage + 1} / {total}
          {st.readerTimeLeft && chapterLeftText(pagePace ?? 0, total - shownPage)}
        </div>
      )}
      {st.readerClock && !menu && <ReaderClock />}

      {menu && (
        <>
          <div className="reader-top">
            <IconButton icon="arrow_back" label="Back" onClick={() => backTo(nav, manga ? mangaPath(manga.id) : '/library')} />
            <div className="title" style={{ flex: 1, minWidth: 0 }}>
              <div className="ellipsis" style={{ fontSize: 16 }}>
                {title}
              </div>
              <div className="ellipsis" style={{ fontSize: 13, opacity: 0.75 }}>
                {chapter?.name}
              </div>
            </div>
            {chapter && (
              <IconButton
                icon={chapter.bookmark ? 'bookmark' : 'bookmark_border'}
                filled={chapter.bookmark}
                label={chapter.bookmark ? 'Remove bookmark' : 'Bookmark chapter'}
                onClick={async () => {
                  await markChapters([chapter.id], { bookmark: !chapter.bookmark });
                  setChapter({ ...chapter, bookmark: !chapter.bookmark });
                }}
              />
            )}
            {sourceUrl && <IconButton icon="public" label="Open in browser" onClick={() => window.open(sourceUrl, '_blank', 'noopener')} />}
            {manga && chapter && <IconButton icon="swap_horiz" label="Find on another source" onClick={() => setSwitching(true)} />}
          </div>
          <div className="reader-bottom">
            <div className="reader-slider">
              <IconButton icon={mode === 'rtl' ? 'skip_next' : 'skip_previous'} label="Previous chapter" disabled={!prevCh} onClick={() => goChapter(prevCh, true)} />
              <div className="slider-pill" style={{ direction: mode === 'rtl' ? 'rtl' : 'ltr' }}>
                <span>{shownPage + 1}</span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, total - 1)}
                  value={shownPage}
                  onChange={(e) => jumpTo(Number(e.target.value))}
                />
                <span>{total}</span>
              </div>
              <IconButton icon={mode === 'rtl' ? 'skip_previous' : 'skip_next'} label="Next chapter" disabled={!nextCh} onClick={() => goChapter(nextCh)} />
            </div>
            <div className="reader-actions">
              <IconButton icon={MODE_ICON[mode]} label={`Reading mode: ${MODE_LABEL[mode]}`} onClick={() => setSheet(true)} />
              <IconButton
                icon="fullscreen"
                label="Fullscreen"
                onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}
              />
              <IconButton icon={st.doublePages ? 'auto_stories' : 'menu_book'} label="Double pages" active={st.doublePages} onClick={() => setSettings({ doublePages: !st.doublePages })} />
              {st.doublePages && wide && paged && mode !== 'vertical' && (
                <IconButton
                  icon="swap_horizontal_circle"
                  label="Move the pairs by one page"
                  active={shift}
                  onClick={() => {
                    if (manga) localStorage.setItem(SHIFT_KEY + manga.id, shift ? '0' : '1');
                    setShift(!shift);
                  }}
                />
              )}
              <IconButton icon={auto ? 'pause_circle' : 'slow_motion_video'} label={auto ? 'Stop auto-scroll' : 'Auto-scroll'} active={auto} onClick={toggleAuto} />
              <IconButton icon={marked ? 'photo_library' : 'image'} label="This page: bookmark, save, share" active={marked} filled={marked} onClick={() => setPageSheet(true)} />
              <IconButton icon="format_list_bulleted" label="Chapters" onClick={() => setChapterList(true)} />
              <IconButton icon="grid_view" label="All pages" disabled={!total} onClick={() => setGrid(true)} />
              <IconButton icon="settings" label="Reader settings" onClick={() => setSheet(true)} />
            </div>
          </div>
        </>
      )}
      {chapterList && chapter && (
        <ChapterListDialog
          chapters={st.skipDuplicates ? withoutDuplicates(order, chapter) : order}
          current={chapter.id}
          onPick={(c) => {
            setChapterList(false);
            setMenu(false);
            if (c.id !== chapter.id) goChapter(c);
          }}
          onClose={() => setChapterList(false)}
        />
      )}
      {grid && pages && (
        <PageGrid
          pages={pages}
          page={shownPage}
          rtl={mode === 'rtl'}
          marked={marks ?? new Set()}
          onPick={(p) => {
            setGrid(false);
            jumpTo(p);
          }}
          onClose={() => setGrid(false)}
        />
      )}
      {pageSheet && manga && chapter && pages && (
        <PageSheet
          title={title}
          chapter={chapter}
          pages={pages}
          choices={paged ? (spreads[spreadOf(pageNow)] ?? [pageNow]) : [pageNow]}
          onMark={toggleMark}
          onClose={() => setPageSheet(false)}
        />
      )}
      {sheet && <ReaderSheet st={st} mangaMode={manga?.readingMode ?? 'default'} onMode={setMode} onClose={() => setSheet(false)} />}
    </div>
  );
}

/** The time and, where the browser says (Chrome, Edge, Android), the battery. */
function ReaderClock() {
  const [now, setNow] = useState(() => new Date());
  const [battery, setBattery] = useState<{ level: number; charging: boolean } | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 5000);
    let b: (EventTarget & { level: number; charging: boolean }) | undefined;
    const read = () => b && setBattery({ level: b.level, charging: b.charging });
    let live = true;
    (navigator as { getBattery?: () => Promise<NonNullable<typeof b>> }).getBattery?.().then((x) => {
      if (!live) return;
      b = x;
      read();
      for (const e of ['levelchange', 'chargingchange']) x.addEventListener(e, read);
    }, () => {});
    return () => {
      live = false;
      clearInterval(t);
      for (const e of ['levelchange', 'chargingchange']) b?.removeEventListener(e, read);
    };
  }, []);
  return (
    <div className="page-number reader-clock">
      {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
      {battery && ` · ${Math.round(battery.level * 100)}%${battery.charging ? ' charging' : ''}`}
    </div>
  );
}

function bgColor(bg: ReaderBg) {
  if (bg === 'white') return '#ffffff';
  if (bg === 'gray') return '#202125';
  if (bg === 'auto') return document.documentElement.dataset.theme === 'light' ? '#ffffff' : '#000000';
  return '#000000';
}

function Preload({ src }: { src: string }) {
  const s = useImageSrc(src);
  return s ? <img src={s} alt="" /> : null;
}

/** every failed page loads again */
const RETRY = 'tw-retry-pages';
function ReaderImage({ src, index, double, crop }: { src: string; index: number; double?: boolean; crop?: boolean }) {
  const resolved = useImageSrc(src);
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const img = useRef<HTMLImageElement>(null);
  const [cut, setCut] = useState<{ css?: string; src?: string } | null>(null);
  const url = resolved && attempt ? `${resolved}${resolved.includes('?') ? '&' : '?'}r=${attempt}` : resolved;
  const ready = state === 'ok';
  // a page that failed: again when the connection is back, or when Retry is pressed on any of them
  useEffect(() => {
    if (state !== 'error') return;
    const again = () => {
      setState('loading');
      setAttempt((a) => a + 1);
    };
    window.addEventListener('online', again);
    window.addEventListener(RETRY, again);
    return () => {
      window.removeEventListener('online', again);
      window.removeEventListener(RETRY, again);
    };
  }, [state]);
  useLayoutEffect(() => {
    if (!ready || !crop || !img.current) return;
    const edges = findBorders(img.current);
    if (!edges) return;
    const css = cropCss(edges);
    let alive = true;
    let made: string | null = null;
    if (css) setCut({ css });
    else
      cropCopy(img.current, edges).then((u) => {
        made = u;
        if (u && alive) setCut({ src: u });
        else if (u) URL.revokeObjectURL(u);
      });
    return () => {
      alive = false;
      setCut(null);
      if (made) URL.revokeObjectURL(made);
    };
  }, [ready, crop, url]);
  return (
    <div className={`page${double ? ' half' : ''}${state === 'ok' ? ' loaded' : ''}`}>
      {state !== 'ok' && (
        <div className="page-status">
          {state === 'loading' ? (
            <>
              <Spinner />
              <span>{index + 1}</span>
            </>
          ) : (
            <>
              <Icon name="broken_image" style={{ fontSize: 40 }} />
              <button
                className="btn tonal small"
                onClick={(e) => {
                  e.stopPropagation();
                  window.dispatchEvent(new Event(RETRY));
                }}
              >
                Retry
              </button>
            </>
          )}
        </div>
      )}
      {url && (
        <img
          ref={img}
          src={cut?.src ?? url}
          alt={`Page ${index + 1}`}
          draggable={false}
          onLoad={() => setState('ok')}
          onError={() => setState('error')}
          style={ready ? (cut?.css ? ({ objectViewBox: cut.css } as React.CSSProperties) : undefined) : { position: 'absolute', opacity: 0 }}
        />
      )}
    </div>
  );
}

function Transition({ current, next, onGo, manga }: { current?: Chapter; next?: Chapter; onGo: () => void; manga?: Manga }) {
  const talk = manga && current && manga.sourceId !== '0' && current.chapterNumber >= 0 && <ChapterTalk manga={manga} chapter={current} />;
  return (
    <div className="transition" onClick={(e) => next && e.stopPropagation()}>
      <div>
        <div className="small-text" style={{ opacity: 0.7 }}>
          Finished:
        </div>
        <div style={{ fontWeight: 500 }}>{current?.name}</div>
      </div>
      {next ? (
        <>
          {talk}
          <div>
            <div className="small-text" style={{ opacity: 0.7 }}>
              Next:
            </div>
            <div style={{ fontWeight: 500 }}>{next.name}</div>
          </div>
          <button className="btn filled" onClick={onGo}>
            Next chapter
          </button>
        </>
      ) : (
        <>
          <div style={{ opacity: 0.8 }}>There's no next chapter</div>
          {talk}
          {manga && <CaughtUp manga={manga} />}
        </>
      )}
    </div>
  );
}

interface Segment {
  chapter: Chapter;
  pages: string[];
}

const ZOOM_KEY = 'readerZoom:';
const SHIFT_KEY = 'readerShift:';
/** The zoom last used for this entry, so the next chapter opens the same */
function savedZoom(mangaId: string) {
  const v = Number(localStorage.getItem(ZOOM_KEY + mangaId));
  return v > 0 ? v : 1;
}

const Webtoon = forwardRef<
  HTMLDivElement,
  {
    segments: Segment[];
    manga?: Manga;
    crop: boolean;
    gap: boolean;
    padding: number;
    zoom: number;
    filter: string;
    startPage: number;
    resetKey: number;
    onPage: (chapterId: string, p: number) => void;
    onTap: (e: React.MouseEvent) => void;
    next?: Chapter;
    autoNext: boolean;
    onNext: () => void;
    onPrev?: () => void;
  }
>(function Webtoon({ segments, manga, crop, gap, padding, zoom, filter, startPage, resetKey, onPage, onTap, next, autoNext, onNext, onPrev }, ref) {
  const container = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const first = segments[0];
  const last = segments[segments.length - 1];

  // restore position (only on a full load: joining the next chapter keeps the scroll)
  useEffect(() => {
    window.scrollTo(0, 0);
    if (startPage > 0 && first)
      requestAnimationFrame(() => document.getElementById(`wt-page-${first.chapter.id}-${startPage}`)?.scrollIntoView());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  // current page = the one crossing the middle of the screen
  useEffect(() => {
    const els = container.current?.querySelectorAll('[data-page]');
    if (!els) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const d = (e.target as HTMLElement).dataset;
          onPage(d.chapter!, Number(d.page));
        }
      },
      { rootMargin: '-50% 0px -50% 0px' },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [segments, onPage]);

  // reaching the end
  useEffect(() => {
    const el = endRef.current;
    if (!el || !last) return;
    let timer: number | undefined;
    const io = new IntersectionObserver(
      (e) => {
        if (e[0].isIntersecting) {
          onPage(last.chapter.id, last.pages.length - 1);
          if (autoNext && next) timer = window.setTimeout(onNext, 1200);
        } else clearTimeout(timer);
      },
      { threshold: 1 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      clearTimeout(timer);
    };
  }, [last, autoNext, next, onNext, onPage]);

  return (
    <div ref={ref} onClick={onTap}>
      <div
        ref={container}
        className={`webtoon${gap ? ' gap' : ''}`}
        style={{ filter, padding: `0 ${padding}%`, ...(zoom !== 1 && { width: `calc(min(900px, 100%) * ${zoom})`, maxWidth: 'none' }) }}
      >
        {onPrev && (
          <div className="transition" style={{ minHeight: 120 }} onClick={(e) => e.stopPropagation()}>
            <button className="btn tonal" onClick={onPrev}>
              <Icon name="arrow_upward" /> Previous chapter
            </button>
          </div>
        )}
        {segments.map((seg, si) => (
          <div key={seg.chapter.id} id={`wt-seg-${seg.chapter.id}`}>
            {si > 0 && (
              <div className="chapter-join">
                <span>Finished: {segments[si - 1].chapter.name}</span>
                <span>Next: {seg.chapter.name}</span>
              </div>
            )}
            {seg.pages.map((p, i) => (
              <div key={p} id={`wt-page-${seg.chapter.id}-${i}`} data-chapter={seg.chapter.id} data-page={i}>
                <ReaderImage src={p} index={i} crop={crop} />
              </div>
            ))}
          </div>
        ))}
      </div>
      <div ref={endRef}>
        <Transition current={last?.chapter} next={next} onGo={onNext} manga={manga} />
      </div>
    </div>
  );
});

function ReaderSheet({ st, mangaMode, onMode, onClose }: { st: Settings; mangaMode: ReadingMode; onMode: (m: ReadingMode) => void; onClose: () => void }) {
  const [tab, setTab] = useState<'mode' | 'general' | 'filter'>('mode');
  const set = (p: Partial<Settings>) => setSettings(p);
  const row = (label: string, value: boolean, key: keyof Settings) => (
    <div className="row" onClick={() => set({ [key]: !value } as Partial<Settings>)}>
      <div className="body">{label}</div>
      <Switch label={label} checked={value} onChange={(v) => set({ [key]: v } as Partial<Settings>)} />
    </div>
  );
  return (
    <Sheet
      onClose={onClose}
      tabs={
        <Tabs
          fill
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'mode', label: 'Reading mode' },
            { value: 'general', label: 'General' },
            { value: 'filter', label: 'Custom filter' },
          ]}
        />
      }
    >
      {tab === 'mode' && (
        <>
          <div className="list-header">For this series</div>
          <div className="chip-row" style={{ flexWrap: 'wrap' }}>
            {(Object.keys(MODE_LABEL) as ReadingMode[]).map((m) => (
              <button key={m} className={`chip${mangaMode === m ? ' selected' : ''}`} onClick={() => onMode(m)}>
                {m !== 'default' && <Icon name={MODE_ICON[m as Mode]} />}
                {m === 'default' ? `Default (${MODE_LABEL[st.readingMode]})` : MODE_LABEL[m]}
              </button>
            ))}
          </div>
          <div className="list-header">Default reading mode</div>
          <div className="chip-row" style={{ flexWrap: 'wrap' }}>
            {(Object.keys(MODE_ICON) as Mode[]).map((m) => (
              <button key={m} className={`chip${st.readingMode === m ? ' selected' : ''}`} onClick={() => set({ readingMode: m })}>
                {MODE_LABEL[m]}
              </button>
            ))}
          </div>
          <div className="list-header">Tap zones</div>
          <div className="chip-row" style={{ flexWrap: 'wrap' }}>
            {(
              [
                ['default', 'L shaped'],
                ['kindle', 'Kindle-ish'],
                ['edge', 'Edge'],
                ['rightleft', 'Right and left'],
                ['disabled', 'Disabled'],
              ] as const
            ).map(([v, l]) => (
              <button key={v} className={`chip${st.tapLayout === v ? ' selected' : ''}`} onClick={() => set({ tapLayout: v })}>
                {l}
              </button>
            ))}
          </div>
          {row('Invert tapping', st.invertTap, 'invertTap')}
          <div className="list-header">Scale type (paged)</div>
          {(
            [
              ['fitScreen', 'Fit screen'],
              ['fitWidth', 'Fit width'],
              ['fitHeight', 'Fit height'],
              ['original', 'Original size'],
            ] as [ScaleType, string][]
          ).map(([v, l]) => (
            <RadioRow key={v} label={l} checked={st.scaleType === v} onClick={() => set({ scaleType: v })} />
          ))}
          {row('Double pages on wide screens', st.doublePages, 'doublePages')}
          <div className="list-header">Webtoon</div>
          <div className="section">
            <div className="field-label">Side padding: {st.webtoonPadding}%</div>
            <input type="range" min={0} max={25} step={5} value={st.webtoonPadding} onChange={(e) => set({ webtoonPadding: Number(e.target.value) })} />
          </div>
          {row('Gap between pages', st.webtoonGap, 'webtoonGap')}
        </>
      )}
      {tab === 'general' && (
        <>
          <div className="list-header">Background color</div>
          <div className="chip-row">
            {(
              [
                ['black', 'Black'],
                ['gray', 'Gray'],
                ['white', 'White'],
                ['auto', 'Automatic'],
              ] as [ReaderBg, string][]
            ).map(([v, l]) => (
              <button key={v} className={`chip${st.readerBg === v ? ' selected' : ''}`} onClick={() => set({ readerBg: v })}>
                {l}
              </button>
            ))}
          </div>
          {row('Crop borders', st.cropBorders, 'cropBorders')}
          <div className="section">
            <div className="field-label">Auto-scroll speed: {st.autoScrollSpeed}</div>
            <input type="range" min={1} max={10} aria-label="Auto-scroll speed" value={st.autoScrollSpeed} onChange={(e) => set({ autoScrollSpeed: Number(e.target.value) })} />
          </div>
          {row('Show page number', st.showPageNumber, 'showPageNumber')}
          {row('Show the time left in the chapter', st.readerTimeLeft, 'readerTimeLeft')}
          {row('Keep screen on', st.keepScreenOn, 'keepScreenOn')}
          {row('Automatically go to next chapter (webtoon)', st.autoNextChapter, 'autoNextChapter')}
          {row('Skip chapters marked read', st.skipRead, 'skipRead')}
          {row('Skip duplicate chapters', st.skipDuplicates, 'skipDuplicates')}
          <div className="section">
            <div className="field-label">Preload pages: {st.preloadPages}</div>
            <input type="range" min={0} max={10} value={st.preloadPages} onChange={(e) => set({ preloadPages: Number(e.target.value) })} />
          </div>
        </>
      )}
      {tab === 'filter' && (
        <>
          <div className="section">
            <div className="field-label">Brightness: {st.brightness}%</div>
            <input type="range" min={20} max={130} value={st.brightness} onChange={(e) => set({ brightness: Number(e.target.value) })} />
          </div>
          <div className="section">
            <div className="field-label">Warm light: {st.warmth ? `${st.warmth}%` : 'off'}</div>
            <input type="range" min={0} max={100} step={5} aria-label="Warm light" value={st.warmth} onChange={(e) => set({ warmth: Number(e.target.value) })} />
          </div>
          {st.warmth > 0 && row('Only in the evening and at night (20:00 to 6:00)', st.warmAtNight, 'warmAtNight')}
          {row('Grayscale', st.grayscale, 'grayscale')}
          {row('Inverted colors', st.invertColors, 'invertColors')}
        </>
      )}
    </Sheet>
  );
}
