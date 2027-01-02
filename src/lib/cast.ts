// Casting the player's video to a TV: Google Cast (Chromecast, Google TV) in Chrome and Edge, AirPlay in Safari.
// The TV loads the video itself, from this server: a video's stream and subtitle addresses work there without
// the sign-in cookie, by their play token (server.mjs, castRequest).

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    __onGCastApiAvailable?: (available: boolean) => void;
    cast?: any;
    chrome?: any;
  }
}

export interface CastVideo {
  /** the stream's address on this server, as the player has it (/ext/anime/…/stream?t=…) */
  url: string;
  type: "hls" | "dash" | "file" | string;
  title: string;
  subtitle?: string;
  image?: string;
  /** seconds to start at */
  start: number;
  subtitles: { url: string; lang: string }[];
  /** index in subtitles to show, or -1 */
  activeSubtitle: number;
  /** on the TV that plays already, without asking which */
  again?: boolean;
}

const SDK = "https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1";
let sdk: Promise<boolean> | null = null;

/** Google Cast works in Chromium browsers on computers and Android (not on iPhone, where all browsers are Safari). */
export const googleCastPossible = () =>
  typeof window !== "undefined" && !!window.chrome && !/iPhone|iPad|iPod/.test(navigator.userAgent);

/** Loads Google's Cast sender library once; resolves whether casting is available. */
export function loadGoogleCast(): Promise<boolean> {
  if (!googleCastPossible()) return Promise.resolve(false);
  if (sdk) return sdk;
  sdk = new Promise<boolean>((resolve) => {
    window.__onGCastApiAvailable = (available) => {
      if (available && window.cast?.framework) {
        window.cast.framework.CastContext.getInstance().setOptions({
          receiverApplicationId: window.chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
          autoJoinPolicy: window.chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED,
        });
      }
      resolve(!!available && !!window.cast?.framework);
    };
    const s = document.createElement("script");
    s.src = SDK;
    s.async = true;
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
    // no answer (blocked, offline): no cast button
    setTimeout(() => resolve(false), 15_000);
  });
  return sdk;
}

const absolute = (u: string) => new URL(u, location.href).href;

const contentType = (type: string) =>
  type === "hls" ? "application/x-mpegurl" : type === "dash" ? "application/dash+xml" : "video/mp4";

/**
 * Asks which TV to cast to (Chrome's own picker), then plays the video there.
 * Resolves the TV's name, or null when the picker was closed. [onTv]: a TV was picked and starts loading.
 */
export async function castWithGoogle(v: CastVideo, onTv: (name: string) => void): Promise<string | null> {
  if (!(await loadGoogleCast())) throw new Error("Casting isn't available in this browser.");
  const { cast, chrome } = window;
  const context = cast.framework.CastContext.getInstance();
  try {
    if (!v.again || !context.getCurrentSession()) await context.requestSession();
  } catch (e) {
    // closing the picker isn't an error
    if (e === "cancel" || (e as any)?.code === "cancel") return null;
    throw new Error("Couldn't connect to the TV.");
  }
  const session = context.getCurrentSession();
  if (!session) return null;
  const name = session.getCastDevice()?.friendlyName ?? "your TV";
  onTv(name);

  const media = new chrome.cast.media.MediaInfo(absolute(v.url), contentType(v.type));
  media.streamType = chrome.cast.media.StreamType.BUFFERED;
  const meta = new chrome.cast.media.GenericMediaMetadata();
  meta.title = v.title;
  if (v.subtitle) meta.subtitle = v.subtitle;
  if (v.image) meta.images = [new chrome.cast.Image(absolute(v.image))];
  media.metadata = meta;
  media.tracks = v.subtitles.map((s, i) => {
    const t = new chrome.cast.media.Track(i + 1, chrome.cast.media.TrackType.TEXT);
    t.trackContentId = absolute(s.url);
    t.trackContentType = "text/vtt";
    t.subtype = chrome.cast.media.TextTrackType.SUBTITLES;
    t.name = s.lang;
    t.language = s.lang;
    return t;
  });
  media.textTrackStyle = new chrome.cast.media.TextTrackStyle();

  const request = new chrome.cast.media.LoadRequest(media);
  request.currentTime = Math.max(0, v.start);
  request.autoplay = true;
  if (v.activeSubtitle >= 0 && v.activeSubtitle < v.subtitles.length) request.activeTrackIds = [v.activeSubtitle + 1];

  const err = await session.loadMedia(request).catch((e: unknown) => e || true);
  if (err) throw new Error("The TV couldn't play this video. Try another server.");
  return name;
}

/** Where the TV is in [url], in seconds; undefined when it plays something else. */
export function castTime(url: string): number | undefined {
  const media = window.cast?.framework?.CastContext.getInstance().getCurrentSession()?.getMediaSession();
  return media?.media?.contentId === absolute(url) ? media.getEstimatedTime() : undefined;
}

/** Shows other subtitles on the TV (an index in the subtitles it was cast with, or -1), while [url] plays there. */
export function castSubtitle(url: string, index: number) {
  const media = window.cast?.framework?.CastContext.getInstance().getCurrentSession()?.getMediaSession();
  if (media?.media?.contentId !== absolute(url)) return;
  const { EditTracksInfoRequest } = window.chrome.cast.media;
  media.editTracksInfo(new EditTracksInfoRequest(index >= 0 ? [index + 1] : []), () => {}, () => {});
}

/** Calls [ended] when the TV is let go, from here, from the TV or from Chrome's own controls. Returns how to stop listening. */
export function onCastEnd(ended: () => void) {
  const { CastContext, CastContextEventType, SessionState } = window.cast.framework;
  const on = (e: any) => e.sessionState === SessionState.SESSION_ENDED && ended();
  CastContext.getInstance().addEventListener(CastContextEventType.SESSION_STATE_CHANGED, on);
  return () => CastContext.getInstance().removeEventListener(CastContextEventType.SESSION_STATE_CHANGED, on);
}

export const stopCast = () => window.cast?.framework?.CastContext.getInstance().endCurrentSession(true);

/** AirPlay (Safari): shows the device picker; Safari then plays the video on the Apple TV itself. */
export const airPlayPossible = (el: HTMLVideoElement | null) =>
  !!el && typeof (el as any).webkitShowPlaybackTargetPicker === "function" && "WebKitPlaybackTargetAvailabilityEvent" in window;

export function showAirPlay(el: HTMLVideoElement) {
  (el as any).webkitShowPlaybackTargetPicker();
}
