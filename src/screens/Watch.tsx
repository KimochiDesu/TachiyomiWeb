import { useLiveQuery } from 'dexie-react-hooks';
import type Hls from 'hls.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Empty, Icon, IconButton, Spinner, TopBar } from '../components/ui';
import { db, type Episode } from '../db';
import { animePath, episodeLabel, formatSeconds, saveWatchProgress, sortEpisodes, watchPath } from '../lib/anime';
import { errorMessage } from '../lib/store';
import { useSettings } from '../settings';
import { animeSource, type HosterInfo, type PlayInfo, type VideoOption } from '../sources/anime';

/** Where a video came from: a hoster (server) and one of its videos (a quality). */
interface Choice {
  hoster: number;
  video: number;
}

/** The anime player, as Aniyomi's: servers and qualities from the extension, subtitles, skip intro, resume. */
export default function Watch() {
  const { episodeId: raw = '' } = useParams();
  const episodeId = decodeURIComponent(raw);
  const nav = useNavigate();
  const { incognito } = useSettings();
  const episode = useLiveQuery(() => db.episodes.get(episodeId), [episodeId]);
  const anime = useLiveQuery(() => (episode ? db.anime.get(episode.animeId) : undefined), [episode?.animeId]);
  const episodes = useLiveQuery(() => (episode ? db.episodes.where('animeId').equals(episode.animeId).toArray() : []), [episode?.animeId]) ?? [];
  const source = anime ? animeSource(anime.sourceId) : undefined;

  const [hosters, setHosters] = useState<HosterInfo[] | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [play, setPlay] = useState<PlayInfo | null>(null);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState('');
  const [panel, setPanel] = useState<'servers' | 'subtitles' | 'audio' | null>(null);
  const [subtitle, setSubtitle] = useState(-1);
  const [levels, setLevels] = useState<{ height: number; bitrate: number }[]>([]);
  const [level, setLevel] = useState(-1);
  const [hlsAudio, setHlsAudio] = useState<{ name: string; lang?: string }[]>([]);
  const [audioTrack, setAudioTrack] = useState(0);
  const [now, setNow] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const lastSave = useRef(0);
  const resumeAt = useRef(0);
  const epRef = useRef<Episode | undefined>(undefined);
  epRef.current = episode;

  // oldest first, to know the previous and next episodes
  const ordered = useMemo(() => sortEpisodes(episodes, 'asc'), [episodes]);
  const index = ordered.findIndex((e) => e.id === episodeId);
  const prev = index > 0 ? ordered[index - 1] : undefined;
  const next = index >= 0 && index < ordered.length - 1 ? ordered[index + 1] : undefined;

  // 1. the episode's servers
  useEffect(() => {
    if (!source || !episode) return;
    let stop = false;
    setHosters(null);
    setChoice(null);
    setPlay(null);
    setError(undefined);
    setLoading('Finding videos…');
    resumeAt.current = episode.seen ? 0 : episode.lastSecondSeen;
    source
      .getHosters(episode)
      .then(async (list) => {
        if (stop) return;
        setHosters(list);
        // the extension's preferred video, otherwise the first that is there; lazy servers list theirs when asked
        const pick = firstChoice(list);
        if (pick) return setChoice(pick);
        for (let h = 0; h < list.length; h++) {
          if (!list[h].lazy) continue;
          const loaded = await source.loadHoster(list[h].token).catch(() => null);
          if (stop) return;
          if (!loaded) continue;
          list = list.map((x, i) => (i === h ? { ...x, ...loaded, lazy: false } : x));
          setHosters(list);
          if (loaded.videos?.length) return setChoice({ hoster: h, video: preferredIndex(loaded.videos) });
        }
        setLoading('');
        setError(list.length ? 'None of the servers have a video for this episode.' : 'No videos found for this episode.');
      })
      .catch((e) => {
        if (stop) return;
        setLoading('');
        setError(errorMessage(e));
      });
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, episode?.id]);

  // 2. the chosen video's address
  const video: VideoOption | undefined = choice && hosters ? hosters[choice.hoster]?.videos?.[choice.video] : undefined;
  useEffect(() => {
    if (!source || !video) return;
    let stop = false;
    setLoading('Loading video…');
    setError(undefined);
    source
      .play(video.token)
      .then((p) => {
        if (stop) return;
        setPlay(p);
        setSubtitle(defaultSubtitle(p));
      })
      .catch((e) => {
        if (stop) return;
        setLoading('');
        setError(errorMessage(e));
      });
    return () => {
      stop = true;
    };
  }, [source, video]);

  // 3. play it
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !play) return;
    let stop = false;
    const keepAt = el.currentTime > 1 ? el.currentTime : resumeAt.current;
    setLevels([]);
    setLevel(-1);
    setHlsAudio([]);
    const start = () => {
      if (keepAt > 0) el.currentTime = keepAt;
      el.play().catch(() => {});
    };
    const fail = (msg: string) => {
      if (stop) return;
      setLoading('');
      setError(msg);
    };
    el.onloadedmetadata = () => {
      setLoading('');
      start();
    };
    el.onerror = () => fail("This video couldn't be played. Try another server or quality.");
    if (play.type === 'hls' && !el.canPlayType('application/vnd.apple.mpegurl')) {
      import('hls.js').then(({ default: HlsJs }) => {
        if (stop) return;
        if (!HlsJs.isSupported()) return fail("This browser can't play this kind of video.");
        const hls = new HlsJs({ maxBufferLength: 60, startPosition: keepAt > 0 ? keepAt : -1 });
        hlsRef.current = hls;
        hls.on(HlsJs.Events.MANIFEST_PARSED, (_e, d) => {
          setLevels(d.levels.map((l) => ({ height: l.height, bitrate: l.bitrate })));
          setLoading('');
          el.play().catch(() => {});
        });
        hls.on(HlsJs.Events.AUDIO_TRACKS_UPDATED, (_e, d) => setHlsAudio(d.audioTracks.map((t) => ({ name: t.name, lang: t.lang }))));
        hls.on(HlsJs.Events.ERROR, (_e, d) => {
          if (!d.fatal) return;
          if (d.type === HlsJs.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
          else fail(`The video stopped loading (${d.details}). Try another server or quality.`);
        });
        el.onloadedmetadata = () => setLoading('');
        hls.loadSource(play.url);
        hls.attachMedia(el);
      });
    } else {
      el.src = play.url;
      el.load();
    }
    return () => {
      stop = true;
      hlsRef.current?.destroy();
      hlsRef.current = null;
      el.removeAttribute('src');
      el.load();
    };
  }, [play]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    for (let i = 0; i < el.textTracks.length; i++) el.textTracks[i].mode = i === subtitle ? 'showing' : 'disabled';
  }, [subtitle, play]);

  // progress: every 10 s, on pause and when leaving
  const save = useCallback(
    (force = false) => {
      const el = videoRef.current;
      const ep = epRef.current;
      if (!el || !ep || incognito || !el.duration || !isFinite(el.duration) || el.currentTime < 1) return;
      const t = Date.now();
      if (!force && t - lastSave.current < 10_000) return;
      lastSave.current = t;
      saveWatchProgress(ep, el.currentTime, el.duration);
    },
    [incognito],
  );
  useEffect(() => {
    const leave = () => save(true);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [save, episodeId]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else boxRef.current?.requestFullscreen?.().catch(() => {});
  };

  // keys, as in most players
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = videoRef.current;
      if (!el || (e.target as HTMLElement)?.closest('input, textarea, select')) return;
      if (e.key === ' ' || e.key === 'k') (el.paused ? el.play() : el.pause(), e.preventDefault());
      else if (e.key === 'ArrowRight' || e.key === 'l') el.currentTime += e.key === 'l' ? 10 : 5;
      else if (e.key === 'ArrowLeft' || e.key === 'j') el.currentTime -= e.key === 'j' ? 10 : 5;
      else if (e.key === 'f') toggleFullscreen();
      else if (e.key === 'm') el.muted = !el.muted;
      else if (e.key === 'N' && next) nav(watchPath(next.id), { replace: true });
      else if (e.key === 'P' && prev) nav(watchPath(prev.id), { replace: true });
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, prev, nav]);

  if (episode === undefined || (episode && anime === undefined)) return <Spinner />;
  if (!episode || !anime)
    return (
      <div>
        <TopBar back title="Player" />
        <Empty message="This episode isn't in this browser anymore." />
      </div>
    );

  const skip = play?.timestamps.find((s) => now >= s.start && now < s.end - 1);
  const qualityName = (v: VideoOption) => v.title || (v.resolution ? `${v.resolution}p` : 'Video');

  return (
    <div className="watch-page">
      <TopBar back backTo={animePath(anime.id)} title={anime.title} subtitle={episodeLabel(episode)} />
      <div className="watch-layout">
        <div className="watch-main">
          <div className="watch-box" ref={boxRef}>
            <video
              ref={videoRef}
              controls
              playsInline
              crossOrigin="anonymous"
              onTimeUpdate={(e) => {
                setNow(e.currentTarget.currentTime);
                save();
              }}
              onPause={() => save(true)}
              onEnded={() => {
                save(true);
                if (next) nav(watchPath(next.id), { replace: true });
              }}
              onDoubleClick={toggleFullscreen}
            >
              {play?.subtitles.map((s, i) => <track key={s.url} kind="subtitles" src={s.url} label={s.lang || `Subtitles ${i + 1}`} />)}
            </video>
            {(loading || error) && (
              <div className="watch-overlay">
                {error ? (
                  <div className="watch-error">
                    <Icon name="error" />
                    <div>{error}</div>
                    {hosters && hosters.length > 0 && (
                      <button className="btn tonal" onClick={() => setPanel('servers')}>
                        Choose another server
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <Spinner />
                    <div className="small-text">{loading}</div>
                  </>
                )}
              </div>
            )}
            {skip && (
              <button className="btn filled watch-skip" onClick={() => videoRef.current && (videoRef.current.currentTime = skip.end)}>
                Skip {skip.name || skip.type.toLowerCase()} <Icon name="fast_forward" />
              </button>
            )}
          </div>

          <div className="watch-controls">
            <IconButton icon="skip_previous" label="Previous episode" disabled={!prev} onClick={() => prev && nav(watchPath(prev.id), { replace: true })} />
            <IconButton icon="replay_10" label="Back 10 seconds" onClick={() => videoRef.current && (videoRef.current.currentTime -= 10)} />
            <IconButton icon="forward_10" label="Forward 10 seconds" onClick={() => videoRef.current && (videoRef.current.currentTime += 10)} />
            <IconButton icon="skip_next" label="Next episode" disabled={!next} onClick={() => next && nav(watchPath(next.id), { replace: true })} />
            <div style={{ flex: 1 }} />
            <button className={`chip${panel === 'servers' ? ' selected' : ''}`} onClick={() => setPanel(panel === 'servers' ? null : 'servers')}>
              <Icon name="dns" /> <span className="label">{video ? serverLabel(hosters?.[choice!.hoster]?.name, qualityName(video)) : 'Servers'}</span>
            </button>
            {levels.length > 1 && (
              <select className="textfield watch-select" value={level} onChange={(e) => (setLevel(Number(e.target.value)), hlsRef.current && (hlsRef.current.currentLevel = Number(e.target.value)))} aria-label="Quality">
                <option value={-1}>Auto</option>
                {levels.map((l, i) => (
                  <option key={i} value={i}>
                    {l.height ? `${l.height}p` : `${Math.round(l.bitrate / 1000)} kbps`}
                  </option>
                ))}
              </select>
            )}
            {(play?.subtitles.length ?? 0) > 0 && (
              <button className={`chip${panel === 'subtitles' ? ' selected' : ''}`} onClick={() => setPanel(panel === 'subtitles' ? null : 'subtitles')}>
                <Icon name="subtitles" /> {subtitle >= 0 ? play!.subtitles[subtitle]?.lang || 'On' : 'Off'}
              </button>
            )}
            {hlsAudio.length > 1 && (
              <button className={`chip${panel === 'audio' ? ' selected' : ''}`} onClick={() => setPanel(panel === 'audio' ? null : 'audio')}>
                <Icon name="audiotrack" /> {hlsAudio[audioTrack]?.name ?? 'Audio'}
              </button>
            )}
            <IconButton icon="fullscreen" label="Full screen" onClick={toggleFullscreen} />
          </div>

          {panel === 'servers' && hosters && (
            <div className="watch-panel">
              {hosters.map((h, hi) => (
                <div key={h.token}>
                  <div className="list-header" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {h.name || 'Videos'}
                    {h.lazy && (
                      <button
                        className="btn small text"
                        onClick={async () => {
                          try {
                            const loaded = await source!.loadHoster(h.token);
                            setHosters((list) => list && list.map((x, i) => (i === hi ? { ...x, ...loaded, lazy: false } : x)));
                          } catch (e) {
                            setHosters((list) => list && list.map((x, i) => (i === hi ? { ...x, lazy: false, error: errorMessage(e) } : x)));
                          }
                        }}
                      >
                        Load
                      </button>
                    )}
                  </div>
                  {h.error && <div className="small-text error-text" style={{ padding: '0 16px 8px' }}>{h.error}</div>}
                  {!h.lazy && !h.error && !h.videos?.length && <div className="small-text muted" style={{ padding: '0 16px 8px' }}>No videos</div>}
                  <div className="chip-row" style={{ paddingTop: 0 }}>
                    {h.videos?.map((v, vi) => (
                      <button
                        key={v.token}
                        className={`chip${choice?.hoster === hi && choice.video === vi ? ' selected' : ''}`}
                        onClick={() => {
                          setChoice({ hoster: hi, video: vi });
                          setPanel(null);
                        }}
                      >
                        {qualityName(v)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          {panel === 'subtitles' && play && (
            <div className="watch-panel chip-row">
              <button className={`chip${subtitle < 0 ? ' selected' : ''}`} onClick={() => (setSubtitle(-1), setPanel(null))}>
                Off
              </button>
              {play.subtitles.map((s, i) => (
                <button key={s.url} className={`chip${subtitle === i ? ' selected' : ''}`} onClick={() => (setSubtitle(i), setPanel(null))}>
                  {s.lang || `Subtitles ${i + 1}`}
                </button>
              ))}
            </div>
          )}
          {panel === 'audio' && (
            <div className="watch-panel chip-row">
              {hlsAudio.map((a, i) => (
                <button
                  key={i}
                  className={`chip${audioTrack === i ? ' selected' : ''}`}
                  onClick={() => {
                    setAudioTrack(i);
                    if (hlsRef.current) hlsRef.current.audioTrack = i;
                    setPanel(null);
                  }}
                >
                  {a.name || a.lang || `Track ${i + 1}`}
                </button>
              ))}
            </div>
          )}
          {episode.summary && <p className="muted container" style={{ whiteSpace: 'pre-line' }}>{episode.summary}</p>}
        </div>

        <div className="watch-episodes">
          <div className="list-header">Episodes</div>
          {[...ordered].reverse().map((e) => (
            <div
              key={e.id}
              className={`row${e.id === episodeId ? ' selected' : ''}${e.seen && e.id !== episodeId ? ' dim' : ''}`}
              onClick={() => e.id !== episodeId && nav(watchPath(e.id), { replace: true })}
            >
              <div className="body">
                <div className="primary-text">{episodeLabel(e)}</div>
                {!e.seen && e.lastSecondSeen > 0 && <div className="secondary-text">Stopped at {formatSeconds(e.lastSecondSeen)}</div>}
              </div>
              {e.id === episodeId && <Icon name="equalizer" style={{ color: 'var(--primary)' }} />}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** "Server · quality", without the server's name twice when the video's title already has it */
function serverLabel(server: string | undefined, quality: string) {
  if (!server || quality.toLowerCase().includes(server.toLowerCase())) return quality;
  return `${server} · ${quality}`;
}

function preferredIndex(videos: VideoOption[]) {
  const i = videos.findIndex((v) => v.preferred);
  return i >= 0 ? i : 0;
}

function firstChoice(list: HosterInfo[]): Choice | null {
  for (let h = 0; h < list.length; h++) {
    const vi = list[h].videos?.findIndex((v) => v.preferred) ?? -1;
    if (vi >= 0) return { hoster: h, video: vi };
  }
  for (let h = 0; h < list.length; h++) if (list[h].videos?.length) return { hoster: h, video: 0 };
  return null;
}

/** English subtitles when there are some, as most anime sites put them first anyway. */
function defaultSubtitle(p: PlayInfo) {
  if (!p.subtitles.length) return -1;
  const en = p.subtitles.findIndex((s) => /^(en|eng|english)\b/i.test(s.lang));
  return en >= 0 ? en : 0;
}
