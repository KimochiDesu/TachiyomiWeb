// A phone as the remote of a player open on another of your devices. What either says goes through the server to your
// own tabs only (server/social.mjs), so both just need to be signed in to the same account.
import { useEffect, useRef } from 'react';
import { onRemote, sendRemote } from './social';

export interface PlayerState {
  tab: string;
  title: string;
  sub: string;
  cover?: string;
  time: number;
  duration: number;
  paused: boolean;
  volume: number;
  prev: boolean;
  next: boolean;
}
export type RemoteDo = 'play' | 'pause' | 'seek' | 'skip' | 'volume' | 'prev' | 'next';
export type RemoteMessage = { hello: true } | { bye: string } | { state: PlayerState } | { to: string; do: RemoteDo; value?: number };

/** a remote says hello this often; a player it hasn't heard from in a bit over two of them stops telling */
export const HELLO_MS = 15_000;
const LISTENING_MS = 35_000;
const TAB = Math.random().toString(36).slice(2, 10);

/** Makes this player one that a remote can find. */
export function usePlayerRemote(video: React.RefObject<HTMLVideoElement>, about: { title: string; sub: string; cover?: string; prev?: () => void; next?: () => void } | null) {
  const now = useRef(about);
  now.current = about;
  const key = about && `${about.title}|${about.sub}|${!!about.prev}|${!!about.next}`;
  const listening = useRef(0);
  const tell = useRef(() => {});
  tell.current = () => {
    const v = video.current;
    const a = now.current;
    if (!v || !a || Date.now() > listening.current) return;
    const state: PlayerState = { tab: TAB, title: a.title, sub: a.sub, cover: a.cover, time: v.currentTime, duration: Number.isFinite(v.duration) ? v.duration : 0, paused: v.paused, volume: v.muted ? 0 : v.volume, prev: !!a.prev, next: !!a.next };
    void sendRemote({ state });
  };
  useEffect(() => tell.current(), [key]);
  useEffect(() => {
    const off = onRemote((msg) => {
      const v = video.current;
      if ('hello' in msg) {
        listening.current = Date.now() + LISTENING_MS;
        tell.current();
      } else if ('to' in msg && msg.to === TAB && v) {
        const n = Number(msg.value) || 0;
        if (msg.do === 'play') void v.play().catch(() => {});
        else if (msg.do === 'pause') v.pause();
        else if (msg.do === 'seek') v.currentTime = n;
        else if (msg.do === 'skip') v.currentTime = Math.max(0, v.currentTime + n);
        else if (msg.do === 'volume') {
          v.muted = false;
          v.volume = Math.min(1, Math.max(0, n));
        } else if (msg.do === 'prev') now.current?.prev?.();
        else if (msg.do === 'next') now.current?.next?.();
      }
    });
    const bye = () => void (Date.now() < listening.current && sendRemote({ bye: TAB }));
    // the video element comes and goes with the page, so its events are caught on their way down
    const on = (e: Event) => e.target === video.current && tell.current();
    const events = ['play', 'pause', 'seeked', 'volumechange', 'durationchange'];
    events.forEach((e) => document.addEventListener(e, on, true));
    return () => {
      off();
      bye();
      events.forEach((e) => document.removeEventListener(e, on, true));
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
