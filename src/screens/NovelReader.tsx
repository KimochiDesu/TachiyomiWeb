// Reading a light novel's chapter: text instead of pages. How far you are is kept in percent (lib/novels.ts).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ChapterTalk } from '../components/ChapterTalk';
import { CaughtUp, ChapterListDialog } from '../components/ReaderExtras';
import { SwitchSourceDialog } from '../components/SwitchSource';
import { Icon, IconButton, Sheet, Spinner, Switch } from '../components/ui';
import { db, displayTitle, type Chapter, type Manga } from '../db';
import { withoutDuplicates } from '../lib/chapterVersions';
import { enqueueDownloads, getChapterPages } from '../lib/downloads';
import { chapterNumberText } from '../lib/format';
import { openedHere } from '../lib/goOn';
import { usualKey } from '../lib/keys';
import { markChapters } from '../lib/library';
import { backTo } from '../lib/navHistory';
import { cleanChapter } from '../lib/novels';
import { neighbourOf, openChapter, recordHistory, refreshChapterFor, useKeepScreenOn, useReadingTime } from '../lib/readerShared';
import { mangaPath, readerPath } from '../lib/routes';
import { errorMessage, toast } from '../lib/store';
import { switchManga } from '../lib/switchSource';
import { scheduleSync } from '../lib/sync';
import { getSettings, setSettings, useSettings, type Settings } from '../settings';
import { knownSource } from '../sources';
import './reader.css';
import './novel.css';

interface Text {
  html: string;
  webUrl: string | null;
}

async function loadText(manga: Manga, chapter: Chapter): Promise<Text> {
  const [page] = await getChapterPages(manga, chapter);
  let text: Text;
  if (page.startsWith('idb-page:')) {
    const kept = await db.pages.get(page.slice(9));
    if (!kept) throw new Error('The downloaded chapter is gone');
    text = JSON.parse(await kept.blob.text());
  } else {
    const res = await fetch(page);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
    text = data;
  }
  if (!text.html?.trim()) throw new Error('This chapter has no text');
  return text;
}

export default function NovelReader() {
  const { chapterId = '' } = useParams();
  const nav = useNavigate();
  const st = useSettings();
  const [open, setOpen] = useState<{ chapter: Chapter; manga: Manga; order: Chapter[]; text?: Text }>();
  const [error, setError] = useState<string>();
  const [percent, setPercent] = useState(0);
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [chapterList, setChapterList] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const article = useRef<HTMLElement>(null);
  /** the chapter whose text is on the screen, at the place it was left: only then scrolling says something */
  const shown = useRef('');
  const openedAt = useReadingTime(chapterId, st.incognito);
  useKeepScreenOn(st.keepScreenOn || speaking);

  const { chapter, manga, order = [], text } = open ?? {};
  const next = neighbourOf(order, chapter, 1);
  const prev = neighbourOf(order, chapter, -1);

  // ---- load ----
  useEffect(() => {
    let alive = true;
    shown.current = '';
    setError(undefined);
    openedHere(chapterId);
    (async () => {
      const found = await openChapter(chapterId);
      if (!alive) return;
      setOpen(found);
      let text: Text;
      try {
        text = await loadText(found.manga, found.chapter);
      } catch (e) {
        // the site may have moved its chapters to new links: as in the manga reader
        const fresh = await refreshChapterFor(found.manga, found.chapter).catch(() => undefined);
        if (!alive) return;
        if (!fresh || fresh.id === found.chapter.id) throw e;
        return void nav(readerPath(fresh.id), { replace: true });
      }
      if (!alive) return;
      setOpen({ ...found, text });
      openedAt.current = Date.now();
      await recordHistory(found.chapter);
    })().catch((e) => {
      if (!alive) return;
      setError(errorMessage(e));
      setSpeaking(false);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterId]);

  // the connection is back: a chapter that couldn't load tries again
  useEffect(() => {
    if (!error) return;
    const again = () => nav(0);
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [error, nav]);

  // ---- the text, and where it was left ----
  /** how far the page can scroll until the text's end is in view */
  const length = () => {
    const box = article.current!.getBoundingClientRect();
    return Math.max(0, box.bottom + window.scrollY - window.innerHeight);
  };
  const goTo = (p: number) => window.scrollTo(0, (length() * p) / 100);
  useLayoutEffect(() => {
    if (!text || !chapter || !article.current || chapter.id !== chapterId) return;
    article.current.replaceChildren(cleanChapter(text.html, chapter.mangaId.split('::')[0], text.webUrl));
    const start = chapter.read ? 0 : chapter.lastPageRead;
    goTo(start);
    setPercent(start);
    shown.current = chapter.id;
    // only for a new text
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  // ---- progress ----
  useEffect(() => {
    if (!text || !chapter) return;
    let timer: number | undefined;
    let read = chapter.read;
    const save = async (p: number) => {
      // a page of pictures is short until they're there
      const whole = [...(article.current?.querySelectorAll('img') ?? [])].every((i) => i.complete);
      const done = p >= 99 && whole;
      await db.chapters.update(chapter.id, { lastPageRead: done ? 100 : p });
      if (done && !read) {
        read = true;
        await markChapters([chapter.id], { read: true });
        scheduleSync(); // at once: the page is often closed right after the end
      }
    };
    const look = () => {
      if (shown.current !== chapter.id || !article.current) return;
      const max = length();
      const p = max ? Math.min(100, Math.round((window.scrollY / max) * 100)) : 100;
      setPercent(p);
      if (getSettings().incognito) return;
      clearTimeout(timer);
      timer = window.setTimeout(() => void save(p), 300);
    };
    look();
    window.addEventListener('scroll', look, { passive: true });
    article.current?.addEventListener('load', look, true);
    const el = article.current;
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', look);
      el?.removeEventListener('load', look, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  // the next chapters on this device
  useEffect(() => {
    if (!st.keepAhead || !text || !chapter) return;
    const list = st.skipDuplicates ? withoutDuplicates(order, chapter) : order;
    const i = list.findIndex((c) => c.id === chapter.id);
    if (i >= 0) enqueueDownloads(list.slice(i + 1).filter((c) => !c.read).slice(0, st.keepAhead)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, st.keepAhead]);

  const go = useCallback(
    (c: Chapter | undefined, back = false) => {
      if (!c) return toast(back ? 'There is no previous chapter' : 'There is no next chapter');
      nav(readerPath(c.id), { replace: true });
    },
    [nav],
  );

  // ---- read aloud ----
  const canSpeak = 'speechSynthesis' in window;
  useEffect(() => {
    if (!speaking || !text || !article.current || !chapter) return;
    const lang = knownSource(chapter.mangaId.split('::')[0])?.lang;
    const parts = [...article.current.querySelectorAll<HTMLElement>('p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, td')].filter((el) => !el.querySelector('p, li, td') && el.textContent?.trim());
    if (!parts.length) parts.push(article.current);
    let i = Math.max(0, parts.findIndex((el) => el.getBoundingClientRect().bottom > 80));
    let stopped = false;
    const read = () => {
      parts[i - 1]?.classList.remove('spoken');
      if (stopped) return;
      const el = parts[i++];
      if (!el) {
        const after = neighbourOf(order, chapter, 1);
        if (after && getSettings().autoNextChapter) go(after);
        else setSpeaking(false);
        return;
      }
      el.classList.add('spoken');
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      // sentence by sentence: some voices stop in the middle of a long text
      const sentences = el.textContent!.match(/[^.!?。！？]+[.!?。！？]*["'”’」』)]*\s*/g) ?? [el.textContent!];
      sentences.forEach((s, n) => {
        const u = new SpeechSynthesisUtterance(s);
        if (lang && lang !== 'all') u.lang = lang;
        u.rate = getSettings().novelVoiceSpeed;
        if (n === sentences.length - 1) u.onend = read;
        u.onerror = (e) => {
          if (stopped || e.error === 'interrupted' || e.error === 'canceled') return;
          toast("This device can't read it aloud: it may have no voice for this language");
          setSpeaking(false);
        };
        speechSynthesis.speak(u);
      });
    };
    speechSynthesis.cancel();
    read();
    return () => {
      stopped = true;
      speechSynthesis.cancel();
      for (const el of parts) el.classList.remove('spoken');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speaking, text, st.novelVoiceSpeed]);

  // ---- keys ----
  const toggleMark = async () => {
    if (!chapter || !open) return;
    const c = { ...chapter, bookmark: !chapter.bookmark };
    await markChapters([c.id], { bookmark: c.bookmark });
    setOpen({ ...open, chapter: c });
  };
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
  const size = (by: number) => setSettings({ novelSize: Math.min(36, Math.max(12, getSettings().novelSize + by)) });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || sheet || chapterList || switching || (e.target as HTMLElement).closest('input, textarea, select, [role=dialog]')) return;
      const key = usualKey('reader', e.key, getSettings().keys);
      if (key === 'n' || key === 'ArrowRight') go(next);
      else if (key === 'p' || key === 'ArrowLeft') go(prev, true);
      else if (key === 'm') setMenu((m) => !m);
      else if (key === 'b') void toggleMark();
      else if (key === 'f') void fullscreen();
      else if (key === '+' || key === '=') size(1);
      else if (key === '-') size(-1);
      else if (key === 'Escape') menu ? setMenu(false) : backTo(nav, manga ? mangaPath(manga.id) : '/library');
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const sourceUrl = text?.webUrl;
  return (
    <div
      className={`reader novel novel-${st.novelTheme}`}
      style={{ ['--novel-size' as string]: `${st.novelSize}px`, ['--novel-line' as string]: st.novelLine, ['--novel-width' as string]: `${st.novelWidth}px` }}
    >
      {error ? (
        <div className="reader-center">
          <Icon name="error" style={{ fontSize: 40 }} />
          <div className="center">{error}</div>
          <button className="btn tonal" onClick={() => nav(0)}>
            <Icon name="refresh" /> Retry
          </button>
          {manga && chapter && (
            <button className="btn filled" onClick={() => setSwitching(true)}>
              <Icon name="swap_horiz" /> Find on another source
            </button>
          )}
          <button className="btn text" onClick={() => backTo(nav, manga ? mangaPath(manga.id) : '/library')}>
            Back
          </button>
        </div>
      ) : !text || chapter?.id !== chapterId ? (
        <div className="reader-center">
          <Spinner />
        </div>
      ) : (
        <div
          className="novel-page"
          onClick={() => {
            // not after picking words
            if (!window.getSelection()?.toString()) setMenu(!menu);
          }}
        >
          <h1 className="novel-title">{chapter.name}</h1>
          <article ref={article} className={`novel-text${st.novelSerif ? ' serif' : ''}${st.novelJustify ? ' justify' : ''}${/<(p|br|div)\b/i.test(text.html) ? '' : ' plain'}`} />
          <div className="transition" onClick={(e) => e.stopPropagation()}>
            {chapter.chapterNumber >= 0 && manga && manga.sourceId !== '0' && <ChapterTalk manga={manga} chapter={chapter} />}
            {next ? (
              <>
                <div>
                  <div className="small-text" style={{ opacity: 0.7 }}>
                    Next:
                  </div>
                  <div style={{ fontWeight: 500 }}>{next.name}</div>
                </div>
                <button className="btn filled" onClick={() => go(next)}>
                  Next chapter
                </button>
              </>
            ) : (
              manga && <CaughtUp manga={manga} />
            )}
          </div>
        </div>
      )}
      {text && st.showPageNumber && !menu && <div className="page-number">{percent}%</div>}

      {menu && chapter && (
        <>
          <div className="reader-top">
            <IconButton icon="arrow_back" label="Back" onClick={() => backTo(nav, manga ? mangaPath(manga.id) : '/library')} />
            <div className="title" style={{ flex: 1, minWidth: 0 }}>
              <div className="ellipsis" style={{ fontSize: 16 }}>
                {manga && displayTitle(manga)}
              </div>
              <div className="ellipsis" style={{ fontSize: 13, opacity: 0.75 }}>
                {chapter.name}
              </div>
            </div>
            <IconButton icon={chapter.bookmark ? 'bookmark' : 'bookmark_border'} filled={chapter.bookmark} label={chapter.bookmark ? 'Remove bookmark' : 'Bookmark chapter'} onClick={toggleMark} />
            {sourceUrl && <IconButton icon="public" label="Open in browser" onClick={() => window.open(sourceUrl, '_blank', 'noopener')} />}
            {manga?.sourceId !== '0' && <IconButton icon="swap_horiz" label="Find on another source" onClick={() => setSwitching(true)} />}
          </div>
          <div className="reader-bottom">
            <div className="reader-slider">
              <IconButton icon="skip_previous" label="Previous chapter" disabled={!prev} onClick={() => go(prev, true)} />
              <div className="slider-pill">
                <span>{percent}%</span>
                <input type="range" aria-label="Place in the chapter" min={0} max={100} value={percent} onChange={(e) => goTo(Number(e.target.value))} />
              </div>
              <IconButton icon="skip_next" label="Next chapter" disabled={!next} onClick={() => go(next)} />
            </div>
            <div className="reader-actions">
              {canSpeak && <IconButton icon={speaking ? 'stop_circle' : 'volume_up'} label={speaking ? 'Stop reading aloud' : 'Read aloud'} active={speaking} onClick={() => setSpeaking(!speaking)} />}
              <IconButton icon="fullscreen" label="Fullscreen" onClick={fullscreen} />
              <IconButton icon="format_list_bulleted" label="Chapters" onClick={() => setChapterList(true)} />
              <IconButton icon="settings" label="Text settings" onClick={() => setSheet(true)} />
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
            if (c.id !== chapter.id) go(c);
          }}
          onClose={() => setChapterList(false)}
        />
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
            if (!r.chapterId) toast(`${alt.sourceName} doesn't have this chapter: here are its chapters`, undefined, 6000);
            nav(r.chapterId ? readerPath(r.chapterId) : mangaPath(r.seriesId), { replace: true });
          }}
        />
      )}
      {sheet && <TextSheet st={st} canSpeak={canSpeak} onClose={() => setSheet(false)} />}
    </div>
  );
}

const THEMES: [Settings['novelTheme'], string][] = [
  ['site', "The site's"],
  ['white', 'White'],
  ['paper', 'Paper'],
  ['gray', 'Gray'],
  ['black', 'Black'],
];

function TextSheet({ st, canSpeak, onClose }: { st: Settings; canSpeak: boolean; onClose: () => void }) {
  const slider = (label: string, key: 'novelSize' | 'novelLine' | 'novelWidth' | 'novelVoiceSpeed', min: number, max: number, step: number, unit: string) => (
    <label className="row" style={{ cursor: 'default' }}>
      <span className="body">
        <span className="primary-text">{label}</span>
        <input type="range" style={{ width: '100%' }} min={min} max={max} step={step} value={st[key]} onChange={(e) => setSettings({ [key]: Number(e.target.value) })} />
      </span>
      <span className="muted small-text" style={{ minWidth: 52, textAlign: 'right' }}>
        {st[key]}
        {unit}
      </span>
    </label>
  );
  const toggle = (label: string, key: 'novelSerif' | 'novelJustify') => (
    <div className="row" onClick={() => setSettings({ [key]: !st[key] })}>
      <div className="body">{label}</div>
      <Switch label={label} checked={st[key]} onChange={(v) => setSettings({ [key]: v })} />
    </div>
  );
  return (
    <Sheet onClose={onClose}>
      <div className="list-header">Colors</div>
      <div className="chip-row" style={{ flexWrap: 'wrap' }}>
        {THEMES.map(([id, name]) => (
          <button key={id} className={`chip${st.novelTheme === id ? ' selected' : ''}`} aria-pressed={st.novelTheme === id} onClick={() => setSettings({ novelTheme: id })}>
            {name}
          </button>
        ))}
      </div>
      <div className="list-header">Text</div>
      {slider('Size', 'novelSize', 12, 36, 1, ' px')}
      {slider('Space between lines', 'novelLine', 1.2, 2.4, 0.1, '')}
      {slider('Width of the column', 'novelWidth', 400, 1200, 40, ' px')}
      {toggle('Book letters (serif)', 'novelSerif')}
      {toggle('Straight right edge (justified)', 'novelJustify')}
      {canSpeak && (
        <>
          <div className="list-header">Read aloud</div>
          {slider('Speed', 'novelVoiceSpeed', 0.5, 3, 0.1, '×')}
        </>
      )}
    </Sheet>
  );
}
