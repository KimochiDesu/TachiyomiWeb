// On a series' page: when its next episode airs (and a reminder), its trailer, the order of its story, and its
// characters with who voices them and what else they play (AniList).
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { db } from '../db';
import { foldTitle, FORMAT, getAuthor, getCharacter, getOrder, getShow, getVoice, inText, type Entry, type SeriesShow, type Show, type Voice } from '../lib/anilist';
import { animePath } from '../lib/anime';
import { loadReminders, reminderStore, setReminder } from '../lib/reminders';
import { globalSearchPath, mangaPath } from '../lib/routes';
import { errorMessage } from '../lib/store';
import { Cover } from './manga';
import { Dialog, Icon, Spinner } from './ui';

/** Plays a trailer from YouTube; nothing is asked of YouTube before this opens. */
export function TrailerDialog({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  return (
    <Dialog
      title={title}
      className="trailer-dialog"
      onClose={onClose}
      actions={
        <button className="btn text" onClick={onClose}>
          Close
        </button>
      }
    >
      <iframe className="trailer" src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1`} title={`Trailer of ${title}`} allow="autoplay; encrypted-media; fullscreen" allowFullScreen />
    </Dialog>
  );
}

export function NextEpisode({ next }: { next: Show['next'] }) {
  if (!next || next.at < Date.now()) return null;
  return (
    <span className="next-episode" title="When it airs in Japan. Sources usually have it a little later.">
      <Icon name="schedule" />
      Episode {next.episode} airs {inText(next.at)} ({new Date(next.at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })})
    </span>
  );
}

/** Rings when each episode airs. Nothing for what has ended. */
export function RemindButton({ show }: { show: Pick<Show, 'id' | 'title' | 'status'> }) {
  const list = reminderStore.use();
  const [busy, setBusy] = useState(false);
  useEffect(() => void (list || loadReminders()), []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list || show.status === 'FINISHED' || show.status === 'CANCELLED') return null;
  const on = list.some((x) => x.id === show.id);
  return (
    <button
      className={`btn small ${on ? 'filled' : 'tonal'}`}
      aria-pressed={on}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void setReminder(show, !on).finally(() => setBusy(false));
      }}
    >
      <Icon name={on ? 'notifications_active' : 'notification_add'} filled={on} /> {on ? 'Reminder on' : 'Tell me when it airs'}
    </button>
  );
}

/** Your library's page for an entry, by name; undefined when it isn't in there. */
export function useInLibrary() {
  const mine = useLiveQuery(async () => {
    const all = new Map<string, string>();
    for (const m of await db.manga.where('favorite').equals(1).toArray()) all.set(`manga:${foldTitle(m.title)}`, mangaPath(m.id));
    for (const a of await db.anime.where('favorite').equals(1).toArray()) all.set(`anime:${foldTitle(a.title)}`, animePath(a.id));
    return all;
  }, []);
  return (e: Pick<Entry, 'kind' | 'names'>) => e.names.map((n) => mine?.get(`${e.kind}:${n}`)).find(Boolean);
}
const findPath = (e: Entry) => `${e.kind === 'anime' ? '/anime/search' : '/browse/global'}?${new URLSearchParams({ q: e.english ?? e.title })}`;

/** Opens an entry: in your library, else a search on your sources. */
function EntryRow({ entry, lead, sub, here, path, image, onGo }: { entry: Entry; lead?: React.ReactNode; sub: string; here?: boolean; path?: string; image?: string | null; onGo: (to: string) => void }) {
  return (
    <button type="button" className={`row share-row entry-row${here ? ' selected' : ''}`} disabled={here} onClick={() => onGo(path ?? findPath(entry))}>
      {lead}
      <Cover src={image ?? entry.cover ?? undefined} className="cover share-cover" />
      <span className="body">
        <span className="primary-text" style={{ whiteSpace: 'normal' }}>
          {entry.title}
        </span>
        <span className="secondary-text small-text wrap">{sub}</span>
        {(here || path) && <span className="small-text entry-mark">{here ? "You're here" : 'In your library'}</span>}
      </span>
    </button>
  );
}

function useAsked<T>(ask: () => Promise<T>) {
  const [got, setGot] = useState<{ value?: T; error?: string }>();
  useEffect(() => {
    let live = true;
    ask().then((value) => live && setGot({ value }), (e) => live && setGot({ error: errorMessage(e) }));
    return () => {
      live = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return got;
}

function OrderDialog({ show, kind, onClose, onGo }: { show: Show; kind: 'anime' | 'manga'; onClose: () => void; onGo: (to: string) => void }) {
  const got = useAsked(() => getOrder(show.id));
  const inLibrary = useInLibrary();
  return (
    <Dialog
      title={kind === 'anime' ? 'Watch order' : 'Reading order'}
      flush
      onClose={onClose}
      actions={
        <button className="btn text" onClick={onClose}>
          Close
        </button>
      }
    >
      {!got ? (
        <Spinner />
      ) : got.error ? (
        <p className="muted center">{got.error}</p>
      ) : (
        <>
          <p className="muted small-text" style={{ padding: '0 24px 8px' }}>
            In the order they came out.
          </p>
          {got.value!.map((e, i) => (
            <EntryRow
              key={e.id}
              entry={e}
              lead={<span className="order-number">{i + 1}</span>}
              sub={[FORMAT[e.format ?? ''], e.year ?? 'No date yet', e.episodes && e.format !== 'MOVIE' ? `${e.episodes} episode${e.episodes === 1 ? '' : 's'}` : e.chapters && `${e.chapters} chapter${e.chapters === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}
              here={e.id === show.id}
              path={inLibrary(e)}
              onGo={onGo}
            />
          ))}
        </>
      )}
    </Dialog>
  );
}

export function CharacterDialog({ id, name, here, onClose, onGo }: { id: number; name: string; here?: number; onClose: () => void; onGo: (to: string) => void }) {
  const got = useAsked(() => getCharacter(id));
  const inLibrary = useInLibrary();
  const [shown, setShown] = useState<number[]>([]);
  const c = got?.value;
  return (
    <Dialog
      title={name}
      onClose={onClose}
      actions={
        <>
          {c && (
            <a className="btn text" style={{ marginRight: 'auto' }} href={c.url} target="_blank" rel="noopener noreferrer">
              AniList
            </a>
          )}
          <button className="btn text" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      {!got ? (
        <Spinner />
      ) : !c ? (
        <p className="muted center">{got.error ?? 'AniList knows nothing more about them'}</p>
      ) : (
        <>
          <div className="show-head">
            {c.image && <img src={c.image} alt="" />}
            <div>
              {c.native && <div>{c.native}</div>}
              {c.also.length > 0 && <div className="muted small-text">Also {c.also.join(', ')}</div>}
              {c.facts.map(([k, v]) => (
                <div key={k} className="small-text">
                  <span className="muted">{k}:</span> {v}
                </div>
              ))}
            </div>
          </div>
          {c.about.length > 0 && (
            <p style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
              {c.about.map((x, i) =>
                x.spoiler && !shown.includes(i) ? (
                  <button key={i} type="button" className="spoiler-hidden" onClick={() => setShown([...shown, i])}>
                    Spoiler: tap to read
                  </button>
                ) : (
                  <span key={i}>{x.text} </span>
                ),
              )}
            </p>
          )}
          {c.shows.length > 0 && <div className="list-header" style={{ padding: '8px 0' }}>Appears in</div>}
          <div style={{ margin: '0 -24px' }}>
            {c.shows.map((e) => (
              <EntryRow key={e.id} entry={e} sub={[FORMAT[e.format ?? ''], e.year].filter(Boolean).join(' · ')} here={e.id === here} path={inLibrary(e)} onGo={onGo} />
            ))}
          </div>
        </>
      )}
    </Dialog>
  );
}

function VoiceDialog({ id, name, here, onClose, onGo }: { id: number; name: string; here: number; onClose: () => void; onGo: (to: string) => void }) {
  const got = useAsked(() => getVoice(id));
  const inLibrary = useInLibrary();
  const v: Voice | null | undefined = got?.value;
  // what you have first: a voice you know from somewhere
  const roles = (v?.roles ?? []).map((r) => ({ ...r, path: inLibrary(r.show) })).sort((a, b) => Number(!!b.path) - Number(!!a.path));
  return (
    <Dialog
      title={name}
      flush
      onClose={onClose}
      actions={
        <>
          {v && (
            <a className="btn text" style={{ marginRight: 'auto' }} href={v.url} target="_blank" rel="noopener noreferrer">
              AniList
            </a>
          )}
          <button className="btn text" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      {!got ? (
        <Spinner />
      ) : !v ? (
        <p className="muted center">{got.error ?? 'AniList knows nothing more about them'}</p>
      ) : (
        <>
          <p className="muted small-text" style={{ padding: '0 24px 8px' }}>
            {roles.some((r) => r.path) ? 'Roles in your library first, then the best known.' : 'Their best known roles.'}
          </p>
          {roles.map((r, i) => (
            <EntryRow key={i} entry={r.show} image={r.image} sub={`as ${r.character}${r.show.year ? ` · ${r.show.year}` : ''}`} here={r.show.id === here} path={r.path} onGo={onGo} />
          ))}
        </>
      )}
    </Dialog>
  );
}

/** What else someone wrote or drew, with what you have first. */
export function AuthorDialog({ name, title, onClose, onGo }: { name: string; title: string; onClose: () => void; onGo: (to: string) => void }) {
  const got = useAsked(() => getAuthor(name, title));
  const inLibrary = useInLibrary();
  const a = got?.value;
  const works = (a?.works ?? []).map((w) => ({ ...w, path: inLibrary(w) })).sort((x, y) => Number(!!y.path) - Number(!!x.path));
  const have = works.filter((w) => w.path).length;
  return (
    <Dialog
      title={a?.name ?? name}
      flush
      onClose={onClose}
      actions={
        <>
          {a && (
            <a className="btn text" style={{ marginRight: 'auto' }} href={a.url} target="_blank" rel="noopener noreferrer">
              AniList
            </a>
          )}
          <button className="btn text" onClick={onClose}>
            Close
          </button>
          <button className="btn tonal" onClick={() => onGo(globalSearchPath(name))}>
            Search my sources
          </button>
        </>
      }
    >
      {!got ? (
        <Spinner />
      ) : !works.length ? (
        <p className="muted center" style={{ padding: '0 24px' }}>
          {got.error ?? 'AniList knows no manga of theirs'}
        </p>
      ) : (
        <>
          <p className="muted small-text" style={{ padding: '0 24px 8px' }}>
            {have ? `You have ${have} of ${works.length}.` : `${works.length} series, the best known first.`}
          </p>
          {works.map((w) => (
            <EntryRow key={w.id} entry={w} sub={[w.role, FORMAT[w.format ?? ''], w.year].filter(Boolean).join(' · ')} here={foldTitle(w.title) === foldTitle(title)} path={w.path} onGo={onGo} />
          ))}
        </>
      )}
    </Dialog>
  );
}

export function SeriesExtras({ kind, title }: { kind: 'anime' | 'manga'; title: string }) {
  const nav = useNavigate();
  const [show, setShow] = useState<SeriesShow | null>(null);
  const [trailer, setTrailer] = useState(false);
  const [order, setOrder] = useState(false);
  const [voice, setVoice] = useState<{ id: number; name: string } | null>(null);
  const [character, setCharacter] = useState<{ id: number; name: string } | null>(null);
  const go = (to: string) => {
    setOrder(false);
    setVoice(null);
    setCharacter(null);
    nav(to);
  };
  useEffect(() => {
    let live = true;
    setShow(null);
    // AniList doesn't know it, or can't be asked now: the page is complete without this
    getShow(kind, title).then((s) => live && setShow(s), () => {});
    return () => {
      live = false;
    };
  }, [kind, title]);
  const airing = kind === 'anime' && !!show && (!!show.next || show.status === 'NOT_YET_RELEASED');
  if (!show || (!show.characters.length && !show.trailer && !airing && !show.related)) return null;
  return (
    <section className="series-extras">
      {(airing || show.trailer || !!show.related) && (
        <div className="series-extras-line">
          <NextEpisode next={show.next} />
          {show.trailer && (
            <button className="btn small tonal" onClick={() => setTrailer(true)}>
              <Icon name="smart_display" /> Trailer
            </button>
          )}
          {!!show.related && (
            <button className="btn small tonal" onClick={() => setOrder(true)}>
              <Icon name="format_list_numbered" /> {kind === 'anime' ? 'Watch order' : 'Reading order'}
            </button>
          )}
          {airing && <RemindButton show={show} />}
        </div>
      )}
      {show.characters.length > 0 && (
        <>
          <div className="list-header">Characters</div>
          <ul className="cast" aria-label="Characters">
            {show.characters.map((c, i) => (
              <li key={i}>
                <button type="button" className="cast-pictures" aria-label={`About ${c.name}`} disabled={!c.id} onClick={() => setCharacter({ id: c.id!, name: c.name })}>
                  {c.image ? <img src={c.image} alt="" loading="lazy" /> : <span className="cast-none" />}
                  {c.voice?.image && <img className="cast-voice" src={c.voice.image} alt="" loading="lazy" />}
                </button>
                <b>{c.name}</b>
                {c.voice ? (
                  <button type="button" className="cast-name small-text muted" title={`What else ${c.voice.name} plays`} onClick={() => setVoice(c.voice)}>
                    {c.voice.name}
                  </button>
                ) : (
                  <span className="small-text muted">{c.main ? 'Main' : 'Supporting'}</span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {trailer && <TrailerDialog id={show.trailer!} title={show.title} onClose={() => setTrailer(false)} />}
      {order && <OrderDialog show={show} kind={kind} onClose={() => setOrder(false)} onGo={go} />}
      {character && <CharacterDialog id={character.id} name={character.name} here={show.id} onClose={() => setCharacter(null)} onGo={go} />}
      {voice && <VoiceDialog id={voice.id} name={voice.name} here={show.id} onClose={() => setVoice(null)} onGo={go} />}
    </section>
  );
}
