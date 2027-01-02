import { inLastPart, isCredits } from "../lib/credits";
import { openedHere } from "../lib/goOn";
import { usualKey } from "../lib/keys";
import { useLiveQuery } from "dexie-react-hooks";
import type Hls from "hls.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Empty, Icon, IconButton, Spinner, TopBar } from "../components/ui";
import { db, type Episode } from "../db";
import {
  animePath,
  episodeLabel,
  formatSeconds,
  refreshAnime,
  saveWatchProgress,
  sortEpisodes,
  watchPath,
} from "../lib/anime";
import { touchControls } from "../lib/touchControls";
import { errorMessage, toast } from "../lib/store";
import { accountStore } from "../lib/account";
import {
  animeSeriesOf,
  leaveParty,
  personById,
  personName,
  startParty,
} from "../lib/social";
import { useWatchParty } from "../lib/watchParty";
import { airPlayPossible, castSubtitle, castTime, castWithGoogle, googleCastPossible, loadGoogleCast, onCastEnd, showAirPlay, stopCast } from "../lib/cast";
import { ShareDialog } from "../components/ShareDialog";
import { SwitchSourceDialog } from "../components/SwitchSource";
import { switchAnime } from "../lib/switchSource";
import { Glow } from "../components/Glow";
import { OWN_BAR, PlayerBar } from "../components/PlayerBar";
import { useMarks } from "../lib/fillers";
import { usePlayerRemote } from "../lib/remote";
import { PartyChat } from "../components/PartyChat";
import { PicturePanel, RepeatPanel, SoundPanel, SubtitleLines, type Part } from "../components/PlayerExtras";
import { isPlain, pictureStyle, savedPicture, type Picture } from "../lib/picture";
import { CAN_SHAPE, savedSound, shapeSound, type Sound } from "../lib/sound";
import { readSubtitleFile, removeSubtitle, retime, saveSubtitle, serverSubtitles, subtitleForTv, timing, trackOf, type OwnSubtitle } from "../lib/ownSubtitles";
import { getSettings, useSettings } from "../settings";
import {
  adjustCues,
  setSubtitleStyle,
  SUBTITLE_COLORS,
  SUBTITLE_DEFAULTS,
  subtitleCss,
  subtitleStyleStore,
  type SubtitleStyle,
} from "../lib/subtitleStyle";
import {
  animeSource,
  LOCAL_VIDEOS,
  type HosterInfo,
  type PlayInfo,
  type VideoOption,
} from "../sources/anime";

/** Where a video came from: a hoster (server) and one of its videos (a quality). */
interface Choice {
  hoster: number;
  video: number;
}

/** Shows whose episode list this page loaded (once a visit to the site is enough). */
const listLoaded = new Set<string>();

/** The anime player, as Aniyomi's: servers and qualities from the extension, subtitles, skip intro, resume. */
/** Safari's picture-in-picture, where the standard one is missing */
type WebkitVideo = HTMLVideoElement & {
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
};
/** Chrome's and Edge's small window for any part of a page: the plain one shows the video without its subtitles. */
const docPip = (
  window as { documentPictureInPicture?: { requestWindow: (o: { width: number; height: number }) => Promise<Window> } }
).documentPictureInPicture;
const PIP =
  !!docPip ||
  !!document.pictureInPictureEnabled ||
  !!(document.createElement("video") as WebkitVideo).webkitSupportsPresentationMode?.("picture-in-picture");

export default function Watch() {
  const { episodeId: raw = "" } = useParams();
  const episodeId = decodeURIComponent(raw);
  const nav = useNavigate();
  const { incognito, glow } = useSettings();
  const episode = useLiveQuery(() => db.episodes.get(episodeId), [episodeId]);
  const anime = useLiveQuery(
    () => (episode ? db.anime.get(episode.animeId) : undefined),
    [episode?.animeId],
  );
  const episodes =
    useLiveQuery(
      () =>
        episode
          ? db.episodes.where("animeId").equals(episode.animeId).toArray()
          : [],
      [episode?.animeId],
    ) ?? [];
  const source = anime ? animeSource(anime.sourceId) : undefined;
  // a show synced from another device may have only the episodes with progress here (no next, no autoplay): when the
  // list has gaps, load it once
  const gaps =
    episodes.length > 0 &&
    episodes.length < Math.max(...episodes.map((e) => e.episodeNumber));
  useEffect(() => {
    if (!anime || !source || !gaps || listLoaded.has(anime.id)) return;
    listLoaded.add(anime.id);
    refreshAnime(anime, { details: !anime.initialized, episodes: true }).catch(() => {});
  }, [anime, source, gaps]);

  const [hosters, setHosters] = useState<HosterInfo[] | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [play, setPlay] = useState<PlayInfo | null>(null);
  const [error, setError] = useState<string>();
  const [switching, setSwitching] = useState(false);
  const [loading, setLoading] = useState("");
  const [panel, setPanel] = useState<
    "servers" | "subtitles" | "subStyle" | "audio" | "speed" | "lines" | "repeat" | "sound" | "picture" | null
  >(null);
  // a server that doesn't play makes the player try the next one, unless you picked that video yourself
  const [note, setNote] = useState("");
  // a Cast button: Google Cast (Chrome, Edge) or AirPlay (Safari), when the browser has one
  const [castKind, setCastKind] = useState<"google" | "airplay" | null>(null);
  /** what the TV does, while this page casts to one */
  const [onTv, setOnTv] = useState("");
  useEffect(() => (castKind === "google" ? onCastEnd(() => setOnTv("")) : undefined), [castKind]);
  // AniSkip's opening/ending times, for sources that don't give any
  const [aniSkip, setAniSkip] = useState<PlayInfo["timestamps"]>([]);
  // the next episode starts by itself after a short countdown (can be turned off)
  const [autoplay, setAutoplay] = useState(
    () => localStorage.getItem("watchAutoplay") !== "0",
  );
  // openings and endings are left out by themselves (off until you turn it on)
  const [autoSkip, setAutoSkip] = useState(() => localStorage.getItem("watchAutoSkip") === "1");
  const skipped = useRef(new Set<string>());
  const [countdown, setCountdown] = useState<number | null>(null);
  const tried = useRef(new Set<string>());
  const manual = useRef(false);
  const hostersRef = useRef<HosterInfo[] | null>(null);
  hostersRef.current = hosters;
  const choiceRef = useRef<Choice | null>(null);
  choiceRef.current = choice;
  // playback speed, remembered for each show (this browser)
  const [speed, setSpeed] = useState(1);
  // theater mode: the video as wide as the window, the episodes under it (remembered in this browser)
  const [theater, setTheater] = useState(
    () => localStorage.getItem("watchTheater") === "1",
  );
  const toggleTheater = () =>
    setTheater((t) => {
      localStorage.setItem("watchTheater", t ? "0" : "1");
      return !t;
    });
  const currentRow = useRef<HTMLDivElement>(null);
  const [subtitle, setSubtitle] = useState(-1);
  // a part that plays again and again, until the next episode
  const [part, setPart] = useState<Part | null>(null);
  useEffect(() => setPart(null), [episodeId]);
  const [sound, setSound] = useState<Sound>(savedSound);
  const [picture, setPicture] = useState<Picture>(savedPicture);
  const changePicture = (p: Picture) => {
    setPicture(p);
    localStorage.setItem("playerPicture", JSON.stringify(p));
  };
  const changeSound = (s: Sound) => {
    setSound(s);
    localStorage.setItem("playerSound", JSON.stringify(s));
    if (videoRef.current) shapeSound(videoRef.current, s);
  };
  // subtitle files of your own, for this episode: listed after the source's
  const [ownSubs, setOwnSubs] = useState<OwnSubtitle[]>([]);
  const subs = useMemo(() => [...(play?.subtitles ?? []), ...ownSubs], [play, ownSubs]);
  const ownPicked = useRef(-1);
  ownPicked.current = play ? subtitle - play.subtitles.length : -1;
  useEffect(() => {
    setOwnSubs((o) => (o.forEach((s) => URL.revokeObjectURL(s.url)), []));
    ownPicked.current = -1;
    // what's on the TV isn't this one
    castUrl.current = "";
  }, [episodeId]);
  // and those an admin put on the server for everyone
  const gotSaved = useRef("");
  useEffect(() => {
    const ep = epRef.current;
    if (!source || !play || !ep || gotSaved.current === ep.id) return;
    gotSaved.current = ep.id;
    serverSubtitles(source.id, ep.url).then(
      (saved) => {
        if (epRef.current?.id !== ep.id || !saved.length) return;
        setOwnSubs((o) => [...saved, ...o]);
        // a video without others starts with them
        if (!play.subtitles.length && rememberedPick(ep.animeId)?.subtitle !== "") setSubtitle(0);
        else setSubtitle((i) => (i >= play.subtitles.length ? i + saved.length : i));
      },
      () => {},
    );
  }, [source, play]);
  /** Shows it; what an admin adds is kept on the server for everyone. `id`: in place of that one. */
  const addSubtitle = async (s: OwnSubtitle, said: string, id?: string) => {
    const ep = epRef.current;
    let kept = s;
    if (accountStore.get().admin && source && ep) {
      try {
        kept = await saveSubtitle(source.id, ep.url, s, id);
        said += ". Saved on the server for everyone";
      } catch (e) {
        said += `, only here: ${errorMessage(e)}`;
      }
    }
    if (epRef.current?.id !== ep?.id) return;
    setOwnSubs((o) => [...o.filter((x) => !id || x.id !== id), kept]);
    setSubtitle(subs.length - (id ? 1 : 0));
    toast(said);
  };
  const dropSubtitle = async (s: OwnSubtitle) => {
    const ep = epRef.current;
    if (!source || !ep || !s.id || !confirm(`Remove "${s.lang}" from the server? It goes for everyone.`)) return;
    try {
      await removeSubtitle(source.id, ep.url, s.id);
      setSubtitle(-1);
      setOwnSubs((o) => o.filter((x) => x.id !== s.id));
    } catch (e) {
      toast(errorMessage(e));
    }
  };
  const openSubtitles = async (file: File | undefined) => {
    if (!file || !play) return;
    try {
      const s = await readSubtitleFile(file);
      setPanel(null);
      await addSubtitle(s, `Showing ${file.name}`);
    } catch (e) {
      toast(errorMessage(e), undefined, 6000);
    }
  };
  const [syncing, setSyncing] = useState(false);
  /** Adds a copy of the subtitles showing that fits the video, and shows that. */
  const syncSubtitles = async () => {
    const shown = subs[subtitle];
    if (!source || !play || !shown || syncing) return;
    setSyncing(true);
    const at = episodeId;
    try {
      const text = async (url: string) => {
        const r = await fetch(url);
        if (!r.ok) throw new Error("Those subtitles couldn't be loaded");
        return r.text();
      };
      const vtt = await text(shown.url);
      const others = play.subtitles.filter((s) => s !== shown).slice(0, 6);
      const refs = await Promise.all(others.map((s) => text(s.url).then(timing, () => [])));
      const { shift, scale } = await source.autosync(play, timing(vtt), refs);
      if (epRef.current?.id !== at) return;
      // what was moved by hand before is in the new times
      setSubtitleStyle({ delay: 0 });
      if (Math.abs(shift) < 0.1 && scale === 1) return void toast("These subtitles are already in sync");
      // the server keeps the synced one in place of the one it was made from
      await addSubtitle(
        trackOf(retime(vtt, shift, scale), `${shown.lang || "Subtitles"}, synced`),
        `Synced: ${Math.abs(shift).toFixed(1)} s ${shift < 0 ? "sooner" : "later"}${scale === 1 ? "" : ", and at the video's speed"}`,
        ownSubs[subtitle - play.subtitles.length]?.id,
      );
    } catch (e) {
      toast(`${errorMessage(e)}. You can move them by hand under Style, Timing.`, undefined, 8000);
    } finally {
      setSyncing(false);
    }
  };
  const subStyle = subtitleStyleStore.use();
  // the bar shows while the mouse moves, after a tap or a key, and while paused
  const [paused, setPaused] = useState(true);
  const [awake, setAwake] = useState(false);
  const barShown = awake || paused;
  const [levels, setLevels] = useState<{ height: number; bitrate: number }[]>(
    [],
  );
  const [level, setLevel] = useState(-1);
  const [hlsAudio, setHlsAudio] = useState<{ name: string; lang?: string }[]>(
    [],
  );
  const [audioTrack, setAudioTrack] = useState(0);
  const [now, setNow] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const lastSave = useRef(0);
  const resumeAt = useRef(0);
  const epRef = useRef<Episode | undefined>(undefined);
  /** the episode of the video in the player: the last one's, until the new one's is found */
  const videoOf = useRef<string | undefined>(undefined);
  // a watch party (?party=<id>): play, pause and seek reach the others in it
  const partyLocation = useLocation();
  const partyId = new URLSearchParams(partyLocation.search).get("party");
  const goEpisode = (id: string) =>
    nav(`${watchPath(id)}${partyId ? `?party=${encodeURIComponent(partyId)}` : ""}`, { replace: true });
  const party = useWatchParty(partyId, videoRef, episode, episodes, goEpisode, () =>
    nav(watchPath(episodeId), { replace: true }),
  );
  const accounts = accountStore.use();
  // from a poll or a planned party (the people going): ask who to invite right away
  const askInvite = (partyLocation.state as { invite?: boolean | string[] } | null)?.invite;
  const [inviting, setInviting] = useState(() => !!askInvite);
  const partyRef = useRef(partyId);
  partyRef.current = partyId;
  epRef.current = episode;

  // oldest first, to know the previous and next episodes
  const ordered = useMemo(() => sortEpisodes(episodes, "asc"), [episodes]);
  const index = ordered.findIndex((e) => e.id === episodeId);
  const prev = index > 0 ? ordered[index - 1] : undefined;
  const next =
    index >= 0 && index < ordered.length - 1 ? ordered[index + 1] : undefined;
  usePlayerRemote(
    videoRef,
    anime && episode
      ? {
          title: anime.title,
          sub: episodeLabel(episode),
          cover: anime.thumbnailUrl,
          prev: prev && (() => goEpisode(prev.id)),
          next: next && (() => goEpisode(next.id)),
        }
      : null,
  );
  const markOf = useMarks(anime?.title);

  // 1. the episode's servers
  useEffect(() => {
    if (!source || !episode) return;
    let stop = false;
    setHosters(null);
    setChoice(null);
    setPlay(null);
    setError(undefined);
    setNote("");
    tried.current = new Set();
    manual.current = false;
    setLoading("Finding videos…");
    const remembered = rememberedPick(episode.animeId);
    // in a watch party, where the party is wins over where you stopped
    resumeAt.current = episode.seen || partyId ? 0 : episode.lastSecondSeen;
    skipped.current = new Set();
    source
      .getHosters(episode)
      .then(async (list) => {
        if (stop) return;
        setHosters(list);
        // the server and quality used last time for this show, if it has them
        const lazyRemembered = remembered
          ? list.findIndex((h) => h.lazy && h.name === remembered.server)
          : -1;
        if (lazyRemembered >= 0) {
          const loaded = await source
            .loadHoster(list[lazyRemembered].token)
            .catch(() => null);
          if (stop) return;
          if (loaded)
            list = list.map((x, i) =>
              i === lazyRemembered ? { ...x, ...loaded, lazy: false } : x,
            );
          setHosters(list);
        }
        // otherwise the extension's preferred video, or the first that is there; lazy servers list theirs when asked
        const pick = rememberedChoice(list, remembered) ?? firstChoice(list);
        if (pick) return setChoice(pick);
        for (let h = 0; h < list.length; h++) {
          if (!list[h].lazy) continue;
          const loaded = await source
            .loadHoster(list[h].token)
            .catch(() => null);
          if (stop) return;
          if (!loaded) continue;
          list = list.map((x, i) =>
            i === h ? { ...x, ...loaded, lazy: false } : x,
          );
          setHosters(list);
          if (loaded.videos?.length)
            return setChoice({
              hoster: h,
              video: preferredIndex(loaded.videos),
            });
        }
        setLoading("");
        setError(
          list.length
            ? "None of the servers have a video for this episode."
            : "No videos found for this episode.",
        );
      })
      .catch((e) => {
        if (stop) return;
        setLoading("");
        setError(errorMessage(e));
      });
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, episode?.id]);

  // 2. the chosen video's address
  const video: VideoOption | undefined =
    choice && hosters
      ? hosters[choice.hoster]?.videos?.[choice.video]
      : undefined;
  useEffect(() => {
    if (!source || !video) return;
    let stop = false;
    setLoading("Loading video…");
    setError(undefined);
    source
      .play(video.token)
      .then((p) => {
        if (stop) return;
        setPlay(p);
        // another server or quality of the same episode: your own file stays on
        const own = ownPicked.current;
        setSubtitle(
          own >= 0 ? p.subtitles.length + own : defaultSubtitle(
            p,
            episode ? rememberedPick(episode.animeId)?.subtitle : undefined,
          ),
        );
      })
      .catch((e) => {
        if (stop) return;
        fallback(errorMessage(e));
      });
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, video]);

  // 3. play it
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !play) return;
    let stop = false;
    const playing = (videoOf.current = epRef.current?.id);
    const keepAt = el.currentTime > 1 ? el.currentTime : resumeAt.current;
    setLevels([]);
    setLevel(-1);
    setHlsAudio([]);
    const start = () => {
      if (keepAt > 0) el.currentTime = keepAt;
      el.playbackRate = speedRef.current;
      // in a watch party, the party says when to play
      if (!partyRef.current) el.play().catch(() => {});
    };
    // nothing within 30 s counts as not working
    const slow = window.setTimeout(
      () => fail("This video took too long to start."),
      30_000,
    );
    const ok = () => {
      window.clearTimeout(slow);
      setLoading("");
      setNote("");
      el.playbackRate = speedRef.current;
      rememberWorking();
    };
    const fail = (msg: string) => {
      window.clearTimeout(slow);
      if (stop) return;
      stop = true;
      fallback(msg);
    };
    el.onloadedmetadata = () => {
      ok();
      start();
    };
    el.onerror = () =>
      fail(
        source?.id === LOCAL_VIDEOS
          ? "This browser can't play this file. Try the app, which plays more kinds."
          : "This video couldn't be played. Try another server or quality.",
      );
    if (
      play.type === "hls" &&
      !el.canPlayType("application/vnd.apple.mpegurl")
    ) {
      import("hls.js").then(({ default: HlsJs }) => {
        if (stop) return;
        if (!HlsJs.isSupported())
          return fail("This browser can't play this kind of video.");
        const hls = new HlsJs({
          maxBufferLength: 60,
          startPosition: keepAt > 0 ? keepAt : -1,
        });
        hlsRef.current = hls;
        // the extension's subtitle list is what the picker shows; the stream's own stay hidden
        hls.subtitleDisplay = false;
        hls.on(HlsJs.Events.MANIFEST_PARSED, (_e, d) => {
          setLevels(
            d.levels.map((l) => ({ height: l.height, bitrate: l.bitrate })),
          );
          setLoading("");
          el.playbackRate = speedRef.current;
          if (!partyRef.current) el.play().catch(() => {});
        });
        hls.on(HlsJs.Events.AUDIO_TRACKS_UPDATED, (_e, d) => {
          setHlsAudio(
            d.audioTracks.map((t) => ({ name: t.name, lang: t.lang })),
          );
          // the audio picked last time for this show (a dub, say)
          const want = epRef.current && rememberedPick(epRef.current.animeId)?.audio;
          const i = want
            ? d.audioTracks.findIndex((t) => (t.lang || t.name) === want)
            : -1;
          if (i >= 0 && hls.audioTrack !== i) hls.audioTrack = i;
          setAudioTrack(i >= 0 ? i : hls.audioTrack >= 0 ? hls.audioTrack : 0);
        });
        hls.on(HlsJs.Events.ERROR, (_e, d) => {
          if (!d.fatal) return;
          if (d.type === HlsJs.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
          else
            fail(
              `The video stopped loading (${d.details}). Try another server or quality.`,
            );
        });
        el.onloadedmetadata = ok;
        hls.loadSource(play.url);
        hls.attachMedia(el);
      });
    } else {
      el.src = play.url;
      el.load();
    }
    return () => {
      stop = true;
      window.clearTimeout(slow);
      // another server or quality goes on from here: unloading the video forgets where it was
      if (epRef.current?.id === playing && el.currentTime > 1)
        resumeAt.current = el.currentTime;
      hlsRef.current?.destroy();
      hlsRef.current = null;
      el.removeAttribute("src");
      el.load();
    };
  }, [play]);

  // only the subtitle picked shows: the stream's own (an HLS manifest's, which hls.js adds
  // and turns on by default) and the last episode's stay off, so two languages never pile up
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const apply = () => {
      const ours = Array.from(el.querySelectorAll("track")).map((t) => t.track);
      const want = subtitle >= 0 ? ours[subtitle] : undefined;
      if (want) adjustCues(want, subStyle, el.closest(".bar-shown") && el);
      for (let i = 0; i < el.textTracks.length; i++) {
        const t = el.textTracks[i];
        const mode = t === want ? "showing" : "disabled";
        if (t.mode !== mode) t.mode = mode;
      }
    };
    apply();
    const trackEls = Array.from(el.querySelectorAll("track"));
    trackEls.forEach((t) => t.addEventListener("load", apply));
    el.textTracks.addEventListener("addtrack", apply);
    el.textTracks.addEventListener("change", apply);
    return () => {
      trackEls.forEach((t) => t.removeEventListener("load", apply));
      el.textTracks.removeEventListener("addtrack", apply);
      el.textTracks.removeEventListener("change", apply);
    };
  }, [subtitle, play, subStyle, subs, barShown]);

  // a new episode starts without the last one's AniSkip times or countdown
  useEffect(() => {
    openedHere(episodeId);
    setAniSkip([]);
    setCountdown(null);
  }, [episodeId]);
  useEffect(() => {
    if (countdown === null || !next) return;
    if (countdown <= 0) {
      // cleared first: the next episode's render must not see a finished countdown and move on again
      setCountdown(null);
      goEpisode(next.id);
      return;
    }
    const t = window.setTimeout(() => setCountdown((c) => (c === null ? c : c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [countdown, next, nav]);

  const speedRef = useRef(speed);
  speedRef.current = speed;
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed;
  }, [speed]);
  const showId = episode?.animeId;
  useEffect(() => {
    if (showId) setSpeed(rememberedPick(showId)?.speed ?? 1);
  }, [showId]);

  /** Remembers this show's working server and quality (and subtitle language), to start with them next time. */
  const rememberWorking = () => {
    const ep = epRef.current;
    const list = hostersRef.current;
    const c = choiceRef.current;
    const v = c && list?.[c.hoster]?.videos?.[c.video];
    if (!ep || !c || !list || !v) return;
    savePick(ep.animeId, {
      server: list[c.hoster].name ?? "",
      quality: qualityName(v),
    });
  };

  /** The video didn't play: try the next server (or quality) nobody tried yet, or say so. */
  const fallback = async (msg: string) => {
    const list = hostersRef.current;
    const cur = choiceRef.current;
    const curVideo = cur && list?.[cur.hoster]?.videos?.[cur.video];
    if (curVideo) tried.current.add(curVideo.token);
    if (!list || !cur || manual.current || !source) {
      setLoading("");
      setNote("");
      setError(msg);
      return;
    }
    const n = list.length;
    let all = list;
    const load = async (h: number) => {
      if (!all[h].lazy) return;
      const loaded = await source.loadHoster(all[h].token).catch(() => null);
      all = all.map((x, i) =>
        i === h ? { ...x, ...(loaded ?? {}), lazy: false } : x,
      );
      setHosters(all);
    };
    let pick: Choice | null = null;
    // first each other server's preferred video, then any other video
    for (let k = 1; k <= n && !pick; k++) {
      const h = (cur.hoster + k) % n;
      await load(h);
      const vids = all[h].videos ?? [];
      const order = [preferredIndex(vids), ...vids.keys()];
      const v = order.find((i) => vids[i] && !tried.current.has(vids[i].token));
      if (v !== undefined && h !== cur.hoster) pick = { hoster: h, video: v };
    }
    if (!pick) {
      const vids = all[cur.hoster].videos ?? [];
      const v = [...vids.keys()].find((i) => !tried.current.has(vids[i].token));
      if (v !== undefined) pick = { hoster: cur.hoster, video: v };
    }
    if (!pick) {
      setLoading("");
      setNote("");
      setError(tried.current.size > 1 ? `${msg} None of the other servers worked either.` : msg);
      return;
    }
    const from = serverLabel(
      list[cur.hoster].name,
      curVideo ? qualityName(curVideo) : "",
    );
    const to = serverLabel(
      all[pick.hoster].name,
      qualityName(all[pick.hoster].videos![pick.video]),
    );
    setNote(`${from} didn't play: trying ${to}`);
    setPlay(null);
    setChoice(pick);
  };

  // progress: every 10 s, on pause and when leaving
  const save = useCallback(
    (force = false) => {
      const el = videoRef.current;
      const ep = epRef.current;
      if (
        !el ||
        !ep ||
        incognito ||
        !el.duration ||
        !isFinite(el.duration) ||
        el.currentTime < 1
      )
        return;
      const t = Date.now();
      if (!force && t - lastSave.current < 10_000) return;
      lastSave.current = t;
      saveWatchProgress(ep, el.currentTime, el.duration);
    },
    [incognito],
  );
  useEffect(() => {
    const leave = () => save(true);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [save, episodeId]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else
      boxRef.current
        ?.requestFullscreen?.()
        .then(() => {
          // a phone turns to the video's side, as with the browser's own full screen
          const el = videoRef.current;
          const turn = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
          if (el && el.videoWidth > el.videoHeight) return turn?.lock?.("landscape");
        })
        .catch(() => {});
  };
  const leaveFullscreen = () => void (document.fullscreenElement && document.exitFullscreen());

  const [full, setFull] = useState(false);
  useEffect(() => {
    const onChange = () => setFull(!!boxRef.current && document.fullscreenElement === boxRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const sleep = useRef(0);
  const rest = () => (clearTimeout(sleep.current), setAwake(false));
  const wake = () => {
    setAwake(true);
    clearTimeout(sleep.current);
    sleep.current = window.setTimeout(() => setAwake(false), 2500);
  };
  const touched = useRef(false);
  const onVideoClick = () => {
    const el = videoRef.current;
    if (!OWN_BAR || pipWindow || !el || !play) return;
    // a tap shows or hides the bar; a click plays or pauses
    if (touched.current) return awake ? rest() : wake();
    if (el.paused) el.play().catch(() => {});
    else el.pause();
  };
  useEffect(() => () => clearTimeout(sleep.current), []);

  useEffect(() => {
    if (airPlayPossible(videoRef.current)) return setCastKind("airplay");
    if (!googleCastPossible()) return;
    let live = true;
    loadGoogleCast().then((ok) => live && ok && setCastKind("google"));
    return () => {
      live = false;
    };
  }, [play]);

  /** what was sent to the TV, which can be another file than the one here */
  const castUrl = useRef("");
  /** the addresses here of the subtitles the TV has, in its order */
  const castSubs = useRef<string[]>([]);
  // the TV follows the subtitles picked here
  useEffect(() => {
    if (castKind !== "google" || !castUrl.current) return;
    const url = subs[subtitle]?.url;
    const at = url ? castSubs.current.indexOf(url) : -1;
    // opened or synced since: a TV only takes new ones with the video
    if (url && at < 0 && castTime(castUrl.current) !== undefined) void castToTv(castTime(castUrl.current));
    else castSubtitle(castUrl.current, at);
  }, [subtitle, subs, castKind]);

  const subtitleRef = useRef(subtitle);
  subtitleRef.current = subtitle;
  const pipRef = useRef<Window | null>(null);
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  useEffect(() => () => pipRef.current?.close(), []);

  /** Puts the playing video in the small window until that closes, then back in the page. */
  const moveToWindow = (el: HTMLVideoElement, win: Window) => {
    // the page may have been left while the window opened
    if (!boxRef.current) return win.close();
    const move = (to: () => void) => {
      const playing = !el.paused;
      to();
      if (playing && el.paused) el.play().catch(() => {});
    };
    win.document.title = document.title;
    const look = win.document.createElement("style");
    look.textContent =
      "html,body{margin:0;height:100%;background:#000;overflow:hidden}video{display:block;width:100%;height:100%;object-fit:contain;outline:none}";
    win.document.head.append(look);
    move(() => win.document.body.append(el));
    win.addEventListener("pagehide", () => {
      pipRef.current = null;
      setPipWindow(null);
      const box = boxRef.current;
      // left the player: nothing to go back to
      if (box) move(() => box.prepend(el));
      else el.pause();
    });
    pipRef.current = win;
    setPipWindow(win);
  };
  // the subtitle look follows the video; the text is larger there, as the window is small
  useEffect(() => {
    if (!pipWindow) return;
    const css = pipWindow.document.createElement("style");
    css.textContent = subtitleCss("video", { ...subStyle, size: subStyle.size * 1.4 });
    pipWindow.document.head.append(css);
    return () => css.remove();
  }, [pipWindow, subStyle]);

  // picture-in-picture: the video in a small window over other apps (iPhones have their own way of asking)
  const togglePip = async () => {
    const el = videoRef.current as WebkitVideo | null;
    if (!el) return;
    if (pipRef.current) return pipRef.current.close();
    try {
      // with subtitles on, the player itself moves into the small window: they are drawn there as on the page
      if (docPip && !document.pictureInPictureElement && el.readyState >= 1 && subtitleRef.current >= 0) {
        const width = 480;
        const win = await docPip
          .requestWindow({ width, height: Math.round((width * (el.videoHeight || 9)) / (el.videoWidth || 16)) })
          .catch(() => null);
        if (win) return moveToWindow(el, win);
      }
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (document.pictureInPictureEnabled) await el.requestPictureInPicture();
      else
        el.webkitSetPresentationMode?.(
          el.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture",
        );
    } catch (e) {
      // before the video has loaded there is nothing to show
      toast(el.readyState < 1 ? "Wait for the video to load first" : errorMessage(e));
    }
  };

  /** `again`: where the TV is, to go on there with other subtitles */
  const castToTv = async (again?: number) => {
    const el = videoRef.current;
    if (!el || !play) return;
    if (castKind === "airplay") return showAirPlay(el);
    try {
      // of the server's own videos a TV may need another one than this browser
      const forTv = source?.id === LOCAL_VIDEOS ? hosters?.flatMap((h) => h.videos ?? []).find((v) => v.tv) : undefined;
      const there = forTv ? await source!.play(forTv.token, true) : play;
      const own = await Promise.all(
        ownSubs.map(async (s) => ({ here: s.url, lang: s.lang, url: await subtitleForTv(source!.id, s, subStyle.delay).catch(() => "") })),
      ).then((all) => all.filter((s) => s.url));
      const has = [...play.subtitles.slice(0, there.subtitles.length).map((s) => s.url), ...own.map((s) => s.here)];
      const tv = await castWithGoogle({
        url: there.url,
        type: there.type,
        title: anime?.title ?? "",
        subtitle: episode ? episodeLabel(episode) : undefined,
        image: anime?.thumbnailUrl,
        start: again ?? el.currentTime,
        subtitles: [...there.subtitles, ...own],
        activeSubtitle: subs[subtitle] ? has.indexOf(subs[subtitle].url) : -1,
        again: again !== undefined,
      }, (name) => {
        el.pause();
        setOnTv(`Loading on ${name}. This can take half a minute.`);
      });
      if (!tv) return;
      castUrl.current = there.url;
      castSubs.current = has;
      setOnTv(`Playing on ${tv}. The first picture can take half a minute. Pause with the TV's remote or Chrome's cast controls; the subtitles picked here show there.`);
    } catch (e) {
      setOnTv("");
      toast(errorMessage(e));
    }
  };

  // keys, as in most players
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = videoRef.current;
      const t = e.target as HTMLElement | null;
      // browser shortcuts (Ctrl+F, Ctrl+L, ...) stay the browser's
      if (!el || e.ctrlKey || e.metaKey || e.altKey || t?.closest?.("input, textarea, select") || t?.isContentEditable)
        return;
      const key = usualKey("player", e.key, getSettings().keys);
      if (key === " " || key === "k")
        (el.paused ? el.play().catch(() => {}) : el.pause(), e.preventDefault());
      else if (key === "ArrowRight" || key === "l")
        el.currentTime += key === "l" ? 10 : 5;
      else if (key === "ArrowLeft" || key === "j")
        el.currentTime -= key === "j" ? 10 : 5;
      else if (key === "f") toggleFullscreen();
      else if (key === "m") el.muted = !el.muted;
      else if (key === "t") toggleTheater();
      else if (key === "i" && PIP) togglePip();
      else if (key === "N" && next)
        goEpisode(next.id);
      else if (key === "P" && prev)
        goEpisode(prev.id);
      else return;
      wake();
      // handled here only: a focused <video> would otherwise toggle or seek a second time with its own controls
      e.preventDefault();
      e.stopPropagation();
    };
    const windows = pipWindow ? [window, pipWindow] : [window];
    windows.forEach((w) => w.addEventListener("keydown", onKey, true));
    return () => windows.forEach((w) => w.removeEventListener("keydown", onKey, true));
  }, [next, prev, nav, pipWindow]);

  const timestamps = play?.timestamps.length ? play.timestamps : aniSkip;
  const skip = timestamps.find((s) => now >= s.start && now < s.end - 1);
  // the credits lead to the next episode; in a watch party they are only skipped
  const credits = !!skip && !!next && !partyId && isCredits(skip, videoRef.current?.duration ?? 0);
  // no times for the ending: the last part of the episode is taken for it
  const nextUp = credits || (!!next && !partyId && !skip && inLastPart(timestamps, now, videoRef.current?.duration ?? 0));
  const skipName = skip && (skip.name || skip.type.toLowerCase());
  // once each time the episode is opened, so going back to watch one works; never in a watch party, which would lose the others
  useEffect(() => {
    const el = videoRef.current;
    // the last episode's ending must not count for the one just opened, which would be passed over
    if (!skip || !autoSkip || partyId || part || !el || videoOf.current !== episodeId) return;
    if (!el.seekable.length || el.seekable.end(el.seekable.length - 1) < skip.end - 1) return; // a stream that can't jump would start again
    const key = `${episodeId}:${skip.start}`;
    if (skipped.current.has(key)) return;
    skipped.current.add(key);
    // the credits: on to the next episode, unless you say no
    if (next && autoplay && isCredits(skip, el.duration)) return setCountdown(5);
    const from = el.currentTime;
    el.currentTime = Math.min(skip.end, el.duration || skip.end);
    toast(`Skipped the ${skipName}`, { label: "Undo", run: () => void (videoRef.current && (videoRef.current.currentTime = from)) });
  }, [skip, autoSkip, partyId, part, episodeId, skipName]);

  const shown = !!(episode && anime);
  useEffect(() => {
    // in a watch party double speed would leave the others behind
    if (shown && videoRef.current) return touchControls(videoRef.current, () => !partyRef.current);
  }, [shown]);

  // Back returns to the page that opened the player (the anime's page, a history list); opened from a link or a
  // reload, it goes to the anime's page in place of the player
  const location = useLocation();
  const goBack = () =>
    location.key !== "default"
      ? nav(-1)
      : anime && nav(animePath(anime.id), { replace: true });

  // keep the playing episode in view in the episode list
  const listOrder = anime?.episodeOrder;
  useEffect(() => {
    const row = currentRow.current;
    const box = row?.parentElement;
    if (row && box && box.scrollHeight > box.clientHeight)
      box.scrollTop = row.offsetTop - box.clientHeight / 3;
  }, [episodeId, listOrder, episodes.length, theater]);

  if (episode === undefined || (episode && anime === undefined))
    return <Spinner />;
  if (!episode || !anime)
    return (
      <div>
        <TopBar back title="Player" />
        <Empty message="This episode isn't in this browser anymore." />
      </div>
    );

  // the same order as the anime's page (its sort button changes both, and syncs)
  const order = anime.episodeOrder ?? "desc";
  const listed = order === "asc" ? ordered : [...ordered].reverse();

  return (
    <div className="watch-page">
      <TopBar
        back
        onBack={goBack}
        title={
          <Link className="title-link" to={animePath(anime.id)} title="Open the series">
            {anime.title}
          </Link>
        }
        subtitle={episodeLabel(episode)}
        actions={
          <IconButton
            icon="swap_horiz"
            label="Find on another source"
            onClick={() => setSwitching(true)}
          />
        }
      />
      {switching && (
        <SwitchSourceDialog
          kind="anime"
          series={anime}
          number={episode.episodeNumber}
          label={episodeLabel(episode)}
          reason={error ?? (source ? undefined : "its source isn't installed")}
          onClose={() => setSwitching(false)}
          onPick={async (alt, move) => {
            const r = await switchAnime(anime, episode, alt, move);
            setSwitching(false);
            if (move) toast(`Moved to ${alt.sourceName}`);
            if (r.episodeId) nav(watchPath(r.episodeId), { replace: true });
            else {
              toast(`${alt.sourceName} doesn't have this episode: here are its episodes`, undefined, 6000);
              nav(animePath(r.seriesId), { replace: true });
            }
          }}
        />
      )}
      {inviting && (
        <ShareDialog
          items={[animeSeriesOf(anime)]}
          onClose={() => setInviting(false)}
          invite={{
            title: "Watch together",
            action: "Invite",
            chosen: Array.isArray(askInvite) ? askInvite : undefined,
            send: async (to, note) => {
              const el = videoRef.current;
              const p = await startParty(
                to,
                animeSeriesOf(anime),
                { url: episode.url, name: episode.name, number: episode.episodeNumber },
                el ? { playing: !el.paused, position: el.currentTime } : undefined,
                note,
              );
              nav(`${watchPath(episode.id)}?party=${encodeURIComponent(p.id)}`, { replace: true });
              toast("Invited: they'll see it under Social");
            },
          }}
        />
      )}
      <div className={`watch-layout${theater ? " theater" : ""}`}>
        <div className="watch-main">
          <div
            className={`watch-box${barShown ? " bar-shown" : ""}`}
            ref={boxRef}
            style={pictureStyle(picture)}
            onPointerMove={(e) => e.pointerType === "mouse" && wake()}
            onPointerLeave={(e) => e.pointerType === "mouse" && rest()}
            onPointerDown={(e) => {
              touched.current = e.pointerType !== "mouse";
              if (e.target !== videoRef.current) wake();
            }}
            onKeyDown={wake}
          >
            <style>{subtitleCss(".watch-video", subStyle)}</style>
            <video
              ref={videoRef}
              className="watch-video"
              controls={!OWN_BAR || !!pipWindow}
              onClick={onVideoClick}
              playsInline
              crossOrigin="anonymous"
              onTimeUpdate={(e) => {
                const el = e.currentTarget;
                if (part?.to && !el.seeking && el.currentTime >= part.to) el.currentTime = part.from;
                setNow(el.currentTime);
                save();
              }}
              onPause={() => (setPaused(true), save(true))}
              onEnded={() => {
                save(true);
                if (next && autoplay && videoOf.current === episodeId) setCountdown(5);
              }}
              onPlay={(e) => {
                setPaused(false);
                setCountdown(null);
                shapeSound(e.currentTarget, sound);
              }}
              onLoadedMetadata={(e) => {
                // AniSkip, when the source has no times (by the show's title and the episode number)
                const len = e.currentTarget.duration;
                if (play?.timestamps.length || !(episode.episodeNumber > 0)) return;
                const q = new URLSearchParams({
                  title: anime.title,
                  episode: String(episode.episodeNumber),
                  length: String(Math.round(len || 0)),
                });
                fetch(`/skiptimes?${q}`)
                  .then((r) => (r.ok ? r.json() : { times: [] }))
                  .then((d) => setAniSkip(Array.isArray(d.times) ? d.times : []))
                  .catch(() => {});
              }}
              onDoubleClick={toggleFullscreen}
            >
              {subs.map((s, i) => (
                <track
                  key={s.url}
                  kind="subtitles"
                  src={s.url}
                  label={s.lang || `Subtitles ${i + 1}`}
                />
              ))}
            </video>
            {glow && <Glow video={videoRef} />}
            {pipWindow && (
              <div className="watch-overlay watch-next">
                <Icon name="picture_in_picture_alt" />
                <div>Playing in picture-in-picture</div>
                <button className="btn tonal" onClick={togglePip}>
                  Bring it back
                </button>
              </div>
            )}
            <div className="watch-over">
              {(loading || error || !source) && (
                <div className="watch-overlay">
                  {error || !source ? (
                    <div className="watch-error">
                      <Icon name="error" />
                      <div>{error ?? "This show's source isn't installed."}</div>
                      <button
                        className="btn filled"
                        onClick={() => (leaveFullscreen(), setSwitching(true))}
                      >
                        <Icon name="swap_horiz" /> Find on another source
                      </button>
                      {hosters && hosters.length > 0 && (
                        <button
                          className="btn tonal"
                          onClick={() => (leaveFullscreen(), setPanel("servers"))}
                        >
                          Choose another server
                        </button>
                      )}
                    </div>
                  ) : (
                    <>
                      <Spinner />
                      <div className="small-text">{loading}</div>
                      {note && <div className="small-text">{note}</div>}
                    </>
                  )}
                </div>
              )}
              {countdown !== null && next && (
                <div className="watch-overlay watch-next">
                  <div>Next: {episodeLabel(next)}</div>
                  <div className="small-text">Starting in {countdown} s</div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button className="btn text" onClick={() => setCountdown(null)}>
                      Cancel
                    </button>
                    <button
                      className="btn filled"
                      onClick={() => goEpisode(next.id)}
                    >
                      Play now
                    </button>
                  </div>
                </div>
              )}
              {countdown === null && (
                <div className="watch-quick">
                  {skip && !credits && (
                    <button className="btn filled" onClick={() => videoRef.current && (videoRef.current.currentTime = skip.end)}>
                      Skip {skipName} <Icon name="fast_forward" />
                    </button>
                  )}
                  {next && nextUp && (
                    <button className="btn filled" onClick={() => goEpisode(next.id)}>
                      Next episode <Icon name="skip_next" />
                    </button>
                  )}
                </div>
              )}
              {OWN_BAR && play && !pipWindow && <PlayerBar video={videoRef} shown={barShown} full={full} onFullscreen={toggleFullscreen} />}
            </div>
          </div>

          {onTv && (
            <div className="watch-panel" role="status" style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <Icon name="cast_connected" />
              <span style={{ flex: 1 }}>{onTv}</span>
              <button className="btn text" onClick={stopCast}>Stop</button>
            </div>
          )}
          <div className="watch-controls">
            <IconButton
              icon="skip_previous"
              label="Previous episode"
              disabled={!prev}
              onClick={() => prev && goEpisode(prev.id)}
            />
            <IconButton
              icon="replay_10"
              label="Back 10 seconds"
              onClick={() =>
                videoRef.current && (videoRef.current.currentTime -= 10)
              }
            />
            <IconButton
              icon="forward_10"
              label="Forward 10 seconds"
              onClick={() =>
                videoRef.current && (videoRef.current.currentTime += 10)
              }
            />
            <IconButton
              icon="skip_next"
              label="Next episode"
              disabled={!next}
              onClick={() => next && goEpisode(next.id)}
            />
            <div style={{ flex: 1 }} />
            {castKind && play && (
              <IconButton
                icon={castKind === "airplay" ? "airplay" : "cast"}
                label={castKind === "airplay" ? "AirPlay to a TV" : "Cast to a TV"}
                onClick={() => castToTv()}
              />
            )}
            <button
              className={`chip${panel === "servers" ? " selected" : ""}`}
              onClick={() => setPanel(panel === "servers" ? null : "servers")}
            >
              <Icon name="dns" />{" "}
              <span className="label">
                {video
                  ? serverLabel(
                      hosters?.[choice!.hoster]?.name,
                      qualityName(video),
                    )
                  : "Servers"}
              </span>
            </button>
            {levels.length > 1 && (
              <select
                className="textfield watch-select"
                value={level}
                onChange={(e) => (
                  setLevel(Number(e.target.value)),
                  hlsRef.current &&
                    (hlsRef.current.currentLevel = Number(e.target.value))
                )}
                aria-label="Quality"
              >
                <option value={-1}>Auto</option>
                {levels.map((l, i) => (
                  <option key={i} value={i}>
                    {l.height
                      ? `${l.height}p`
                      : `${Math.round(l.bitrate / 1000)} kbps`}
                  </option>
                ))}
              </select>
            )}
            {play && (
              <button
                className={`chip${panel === "subtitles" ? " selected" : ""}`}
                onClick={() =>
                  setPanel(panel === "subtitles" ? null : "subtitles")
                }
              >
                <Icon name="subtitles" />{" "}
                {subtitle >= 0
                  ? subs[subtitle]?.lang || "On"
                  : subs.length ? "Off" : "Subtitles"}
              </button>
            )}
            {play && subtitle >= 0 && (
              <button className={`chip${panel === "lines" ? " selected" : ""}`} onClick={() => setPanel(panel === "lines" ? null : "lines")} title="Everything that's said, to search and go to">
                <Icon name="subject" /> Lines
              </button>
            )}
            {play && !partyId && (
              <button className={`chip${panel === "repeat" || part ? " selected" : ""}`} onClick={() => setPanel(panel === "repeat" ? null : "repeat")} title="Play a part again and again">
                <Icon name="repeat" /> {part?.to ? `${formatSeconds(Math.floor(part.from))}–${formatSeconds(Math.floor(part.to))}` : "Repeat"}
              </button>
            )}
            {play && CAN_SHAPE && (
              <button className={`chip${panel === "sound" || sound.boost > 1 || sound.even ? " selected" : ""}`} onClick={() => setPanel(panel === "sound" ? null : "sound")} title="Louder, and clearer voices">
                <Icon name="volume_up" /> {sound.boost > 1 ? `${sound.boost * 100}%` : "Sound"}
              </button>
            )}
            {play && (
              <button className={`chip${panel === "picture" || !isPlain(picture) ? " selected" : ""}`} onClick={() => setPanel(panel === "picture" ? null : "picture")} title="Brighter, more color, no black bars">
                <Icon name="tune" /> Picture
              </button>
            )}
            {hlsAudio.length > 1 && (
              <button
                className={`chip${panel === "audio" ? " selected" : ""}`}
                onClick={() => setPanel(panel === "audio" ? null : "audio")}
              >
                <Icon name="audiotrack" />{" "}
                {hlsAudio[audioTrack]?.name ?? "Audio"}
              </button>
            )}
            {accounts.me && (
              <button
                className={`chip${partyId ? " selected" : ""}`}
                title={
                  party
                    ? `Watching with ${party.members.map((m) => personName(personById(m))).join(", ")}`
                    : "Watch this together with others on this server"
                }
                onClick={() => {
                  if (!partyId) return setInviting(true);
                  leaveParty(partyId);
                  nav(watchPath(episodeId), { replace: true });
                }}
              >
                <Icon name="groups" />{" "}
                {partyId ? `Watch party · ${party?.members.length ?? 1} (leave)` : "Watch together"}
              </button>
            )}
            <button
              className={`chip${autoplay ? " selected" : ""}`}
              title="Start the next episode by itself"
              onClick={() => {
                localStorage.setItem("watchAutoplay", autoplay ? "0" : "1");
                setAutoplay(!autoplay);
              }}
            >
              <Icon name="autoplay" /> Autoplay {autoplay ? "on" : "off"}
            </button>
            {!partyId && (
              <button
                className={`chip${autoSkip ? " selected" : ""}`}
                aria-pressed={autoSkip}
                title="Openings and endings are left out, where their times are known"
                onClick={() => {
                  localStorage.setItem("watchAutoSkip", autoSkip ? "0" : "1");
                  setAutoSkip(!autoSkip);
                }}
              >
                <Icon name="fast_forward" /> Skip openings {autoSkip ? "on" : "off"}
              </button>
            )}
            <button
              className={`chip${panel === "speed" ? " selected" : ""}`}
              onClick={() => setPanel(panel === "speed" ? null : "speed")}
              title="Playback speed"
            >
              <Icon name="speed" /> {speed}×
            </button>
            {PIP && (
              <IconButton
                icon="picture_in_picture_alt"
                label="Picture-in-picture (I)"
                disabled={!play}
                onClick={togglePip}
              />
            )}
            <IconButton
              icon={theater ? "fit_screen" : "theaters"}
              label={theater ? "Default view (T)" : "Theater mode (T)"}
              active={theater}
              onClick={toggleTheater}
            />
            <IconButton
              icon="fullscreen"
              label="Full screen"
              onClick={toggleFullscreen}
            />
          </div>

          {partyId && <PartyChat partyId={partyId} />}

          {panel === "servers" && hosters && (
            <div className="watch-panel">
              {hosters.map((h, hi) => (
                <div key={h.token}>
                  <div
                    className="list-header"
                    style={{ display: "flex", alignItems: "center", gap: 8 }}
                  >
                    {h.name || "Videos"}
                    {h.lazy && (
                      <button
                        className="btn small text"
                        onClick={async () => {
                          try {
                            const loaded = await source!.loadHoster(h.token);
                            setHosters(
                              (list) =>
                                list &&
                                list.map((x, i) =>
                                  i === hi
                                    ? { ...x, ...loaded, lazy: false }
                                    : x,
                                ),
                            );
                          } catch (e) {
                            setHosters(
                              (list) =>
                                list &&
                                list.map((x, i) =>
                                  i === hi
                                    ? {
                                        ...x,
                                        lazy: false,
                                        error: errorMessage(e),
                                      }
                                    : x,
                                ),
                            );
                          }
                        }}
                      >
                        Load
                      </button>
                    )}
                  </div>
                  {h.error && (
                    <div
                      className="small-text error-text"
                      style={{ padding: "0 16px 8px" }}
                    >
                      {h.error}
                    </div>
                  )}
                  {!h.lazy && !h.error && !h.videos?.length && (
                    <div
                      className="small-text muted"
                      style={{ padding: "0 16px 8px" }}
                    >
                      No videos
                    </div>
                  )}
                  <div className="chip-row" style={{ paddingTop: 0 }}>
                    {h.videos?.map((v, vi) => (
                      <button
                        key={v.token}
                        className={`chip${choice?.hoster === hi && choice.video === vi ? " selected" : ""}`}
                        onClick={() => {
                          manual.current = true;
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
          {panel === "subtitles" && play && (
            <div className="watch-panel chip-row">
              <button
                className={`chip${subtitle < 0 ? " selected" : ""}`}
                onClick={() => (
                  setSubtitle(-1),
                  setPanel(null),
                  savePick(episode.animeId, { subtitle: "" })
                )}
              >
                Off
              </button>
              {subs.map((s, i) => (
                <button
                  key={s.url}
                  className={`chip${subtitle === i ? " selected" : ""}`}
                  onClick={() => (
                    setSubtitle(i),
                    setPanel(null),
                    i < play.subtitles.length && savePick(episode.animeId, { subtitle: s.lang })
                  )}
                >
                  {s.lang || `Subtitles ${i + 1}`}
                </button>
              ))}
              <label className="chip" style={{ cursor: "pointer" }}>
                <Icon name="upload_file" /> Open a file
                <input
                  type="file"
                  accept=".srt,.ass,.ssa,.vtt,.ttml,.dfxp,.xml,.smi,.sami,.sub,.sbv"
                  className="visually-hidden"
                  onChange={(e) => openSubtitles(e.target.files?.[0])}
                />
              </label>
              {subtitle >= 0 && (
                <button className="chip" disabled={syncing} onClick={syncSubtitles}>
                  <Icon name="sync" /> {syncing ? "Syncing…" : "Auto-sync"}
                </button>
              )}
              {accounts.admin && ownSubs[subtitle - play.subtitles.length]?.id && (
                <button className="chip" onClick={() => dropSubtitle(ownSubs[subtitle - play.subtitles.length])}>
                  <Icon name="delete" /> Remove from server
                </button>
              )}
              <button className="chip" onClick={() => setPanel("subStyle")}>
                <Icon name="format_size" /> Style
              </button>
            </div>
          )}
          {panel === "lines" && play && subtitle >= 0 && (
            <SubtitleLines
              track={videoRef.current?.querySelectorAll("track")[subtitle]}
              delay={subStyle.delay}
              now={now}
              onGo={(at) => videoRef.current && (videoRef.current.currentTime = at + 0.01)}
              onRepeat={partyId ? undefined : (p) => {
                setPart(p);
                if (videoRef.current) videoRef.current.currentTime = p.from;
              }}
            />
          )}
          {panel === "repeat" && !partyId && <RepeatPanel part={part} now={now} onChange={setPart} />}
          {panel === "sound" && <SoundPanel sound={sound} onChange={changeSound} />}
          {panel === "picture" && <PicturePanel picture={picture} onChange={changePicture} />}
          {panel === "subStyle" && <SubtitleStylePanel />}
          {panel === "speed" && (
            <div className="watch-panel chip-row">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  className={`chip${speed === s ? " selected" : ""}`}
                  onClick={() => {
                    setSpeed(s);
                    savePick(episode.animeId, { speed: s });
                    setPanel(null);
                  }}
                >
                  {s}×
                </button>
              ))}
            </div>
          )}
          {panel === "audio" && (
            <div className="watch-panel chip-row">
              {hlsAudio.map((a, i) => (
                <button
                  key={i}
                  className={`chip${audioTrack === i ? " selected" : ""}`}
                  onClick={() => {
                    setAudioTrack(i);
                    if (hlsRef.current) hlsRef.current.audioTrack = i;
                    savePick(episode.animeId, { audio: a.lang || a.name });
                    setPanel(null);
                  }}
                >
                  {a.name || a.lang || `Track ${i + 1}`}
                </button>
              ))}
            </div>
          )}
          {episode.summary && (
            <p className="muted container" style={{ whiteSpace: "pre-line" }}>
              {episode.summary}
            </p>
          )}
        </div>

        <div className="watch-episodes">
          <div className="list-header watch-episodes-header">
            <span>Episodes</span>
            <IconButton
              icon="swap_vert"
              label={
                order === "desc"
                  ? "Newest first: show oldest first"
                  : "Oldest first: show newest first"
              }
              onClick={() =>
                db.anime.update(anime.id, {
                  episodeOrder: order === "desc" ? "asc" : "desc",
                })
              }
            />
            <span className="small-text muted">
              {order === "desc" ? "Newest first" : "Oldest first"}
            </span>
          </div>
          {listed.map((e) => (
            <div
              key={e.id}
              ref={e.id === episodeId ? currentRow : undefined}
              className={`row${e.id === episodeId ? " selected" : ""}${e.seen && e.id !== episodeId ? " dim" : ""}`}
              onClick={() =>
                e.id !== episodeId && goEpisode(e.id)
              }
            >
              <div className="body">
                <div className="primary-text">
                  {episodeLabel(e)}
                  {markOf(e) && <span className={`episode-mark ${markOf(e).toLowerCase()}`}>{markOf(e)}</span>}
                </div>
                {!e.seen && e.lastSecondSeen > 0 && (
                  <div className="secondary-text">
                    Stopped at {formatSeconds(e.lastSecondSeen)}
                  </div>
                )}
              </div>
              {e.id === episodeId && (
                <Icon name="equalizer" style={{ color: "var(--primary)" }} />
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

const qualityName = (v: VideoOption) =>
  v.title || (v.resolution ? `${v.resolution}p` : "Video");

/** What worked last time for a show: its server and quality, and the subtitle language picked (this browser). */
interface Pick {
  server?: string;
  quality?: string;
  subtitle?: string;
  audio?: string;
  speed?: number;
}
function rememberedPick(animeId: string): Pick | null {
  try {
    return JSON.parse(localStorage.getItem(`animePick:${animeId}`) ?? "null");
  } catch {
    return null;
  }
}
function savePick(animeId: string, p: Pick) {
  localStorage.setItem(
    `animePick:${animeId}`,
    JSON.stringify({ ...rememberedPick(animeId), ...p }),
  );
}
function rememberedChoice(list: HosterInfo[], r: Pick | null): Choice | null {
  if (!r?.server && r?.server !== "") return null;
  const h = list.findIndex(
    (x) => (x.name ?? "") === r.server && x.videos?.length,
  );
  if (h < 0) return null;
  const vids = list[h].videos!;
  const same = vids.findIndex((v) => qualityName(v) === r.quality);
  return { hoster: h, video: same >= 0 ? same : preferredIndex(vids) };
}

/** "Server · quality", without the server's name twice when the video's title already has it */
function serverLabel(server: string | undefined, quality: string) {
  if (!server || quality.toLowerCase().includes(server.toLowerCase()))
    return quality;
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
  for (let h = 0; h < list.length; h++)
    if (list[h].videos?.length) return { hoster: h, video: 0 };
  return null;
}

/** The language picked last time for the show, else English subtitles when there are some, as most anime sites put them first anyway. */
function defaultSubtitle(p: PlayInfo, remembered?: string) {
  if (!p.subtitles.length) return -1;
  if (remembered === "") return -1;
  if (remembered) {
    const same = p.subtitles.findIndex((s) => s.lang === remembered);
    if (same >= 0) return same;
  }
  const en = p.subtitles.findIndex((s) => /^(en|eng|english)\b/i.test(s.lang));
  return en >= 0 ? en : 0;
}

/** Subtitle size, colour, background, font, height and timing, saved for every show (this browser). */
function SubtitleStylePanel() {
  const s = subtitleStyleStore.use();
  const row = (label: string, chips: React.ReactNode) => (
    <div className="sub-style-row">
      <span className="sub-style-label">{label}</span>
      <div className="chip-row">{chips}</div>
    </div>
  );
  const pick = <K extends keyof SubtitleStyle>(key: K, value: SubtitleStyle[K], label: React.ReactNode) => (
    <button
      key={String(value)}
      className={`chip${s[key] === value ? " selected" : ""}`}
      onClick={() => setSubtitleStyle({ [key]: value } as Partial<SubtitleStyle>)}
    >
      {label}
    </button>
  );
  const delay = Math.round(s.delay * 100) / 100;
  return (
    <div className="watch-panel sub-style">
      {row("Size", [75, 100, 125, 150, 200].map((v) => pick("size", v, `${v}%`)))}
      {row(
        "Colour",
        SUBTITLE_COLORS.map((c) =>
          pick(
            "color",
            c.value,
            <>
              <span className="sub-swatch" style={{ background: c.value }} /> {c.label}
            </>,
          ),
        ),
      )}
      {row("Background", [
        pick("background", "none", "None"),
        pick("background", "outline", "Outline"),
        pick("background", "shadow", "Shadow"),
        pick("background", "box", "See-through box"),
        pick("background", "solid", "Black box"),
      ])}
      {row("Font", [
        pick("font", "sans", "Default"),
        pick("font", "serif", "Serif"),
        pick("font", "mono", "Typewriter"),
        pick("font", "rounded", "Rounded"),
        <button key="bold" className={`chip${s.bold ? " selected" : ""}`} onClick={() => setSubtitleStyle({ bold: !s.bold })}>
          Bold
        </button>,
      ])}
      {row("Height", [pick("raise", 0, "As the file says"), pick("raise", 1, "Raised"), pick("raise", 3, "Higher"), pick("raise", 6, "Much higher")])}
      {row("Timing", [
        <button key="sooner" className="chip" onClick={() => setSubtitleStyle({ delay: Math.round((s.delay - 0.25) * 100) / 100 })}>
          <Icon name="remove" /> Sooner
        </button>,
        <span key="v" className="sub-style-value">
          {delay === 0 ? "In sync" : `${delay > 0 ? "+" : ""}${delay} s`}
        </span>,
        <button key="later" className="chip" onClick={() => setSubtitleStyle({ delay: Math.round((s.delay + 0.25) * 100) / 100 })}>
          <Icon name="add" /> Later
        </button>,
      ])}
      <div className="chip-row">
        <button className="chip" onClick={() => setSubtitleStyle(SUBTITLE_DEFAULTS)}>
          <Icon name="restart_alt" /> Reset
        </button>
      </div>
    </div>
  );
}
