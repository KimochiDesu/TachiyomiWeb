import { useEffect, useRef, useState, type RefObject } from 'react';
import { db, type Episode } from '../db';
import { refreshAnime } from './anime';
import { toast } from './store';
import { joinParty, leaveParty, onPartyEvent, personById, personName, sendPartyState, type Party, type PartyEpisode, type PartyState } from './social';

/**
 * Keeps this player in step with a watch party: what you do (play, pause, seek, another episode) reaches the others,
 * and what they do happens here. [goEpisode] opens an episode of this show by its local id.
 */
export function useWatchParty(
  partyId: string | null,
  videoRef: RefObject<HTMLVideoElement | null>,
  episode: Episode | undefined,
  episodes: Episode[],
  goEpisode: (id: string) => void,
  onEnd: () => void,
) {
  const [party, setParty] = useState<Party | null>(null);
  // changes made here because of the party aren't sent back
  const quietUntil = useRef(0);
  // a state waiting for the video (or the episode) to be ready
  const pending = useRef<{ state: PartyState; got: number } | null>(null);
  // the episode the party moved us to (not sent back as our own change)
  const expected = useRef<string | null>(null);
  const lastUrl = useRef<string | null>(null);
  const live = useRef({ episode, episodes, goEpisode, onEnd });
  live.current = { episode, episodes, goEpisode, onEnd };

  const quiet = (ms = 900) => (quietUntil.current = Date.now() + ms);
  // the last state applied here: sending the same thing back would only echo it
  const applied = useRef<{ playing: boolean; position: number; at: number } | null>(null);

  const apply = (state: PartyState, got: number) => {
    const el = videoRef.current;
    if (!el || el.readyState < 1) {
      pending.current = { state, got };
      return;
    }
    pending.current = null;
    const target = state.position + (state.playing ? (Date.now() - got) / 1000 : 0);
    applied.current = { playing: state.playing, position: target, at: Date.now() };
    quiet();
    if (Math.abs(el.currentTime - target) > 1.5) el.currentTime = target;
    if (state.playing && el.paused) el.play().catch(() => {});
    if (!state.playing && !el.paused) el.pause();
  };

  const follow = (ep: PartyEpisode, state: PartyState, got: number) => {
    const cur = live.current.episode;
    if (cur && cur.url !== ep.url) {
      const find = (list: Episode[]) => list.find((e) => e.url === ep.url) ?? (ep.number >= 0 ? list.find((e) => e.episodeNumber === ep.number) : undefined);
      const go = (match: Episode) => {
        expected.current = match.url;
        pending.current = { state, got };
        live.current.goEpisode(match.id);
      };
      const match = find(live.current.episodes);
      if (match) return go(match);
      // this browser may know only some of the show's episodes (the ones synced with progress): load its list
      void (async () => {
        const anime = await db.anime.get(cur.animeId);
        if (anime) await refreshAnime(anime, { episodes: true }).catch(() => {});
        const loaded = find(await db.episodes.where('animeId').equals(cur.animeId).toArray());
        if (loaded) go(loaded);
        else toast("The watch party moved to an episode this source doesn't list");
      })();
      return;
    }
    apply(state, got);
  };

  // join (again, after a reload) and catch up with where everyone is
  useEffect(() => {
    if (!partyId) return;
    let stop = false;
    joinParty(partyId)
      .then((p) => {
        if (stop) return;
        setParty(p);
        // an older state moved on since: count the time it's been playing (the server's clock)
        follow(p.episode, p.state, Math.min(Date.now(), p.state.at));
      })
      .catch((e) => {
        toast(e.message);
        live.current.onEnd();
      });
    const off = onPartyEvent((ev) => {
      if (ev.type === 'party' && ev.party.id === partyId) setParty(ev.party);
      else if (ev.type === 'party-state' && ev.id === partyId) {
        const who = personName(personById(ev.state.by));
        follow(ev.episode, ev.state, Date.now());
        if (ev.episode.url === live.current.episode?.url) toast(`${who} ${ev.state.playing ? 'played' : 'paused'} at ${Math.floor(ev.state.position / 60)}:${String(Math.floor(ev.state.position % 60)).padStart(2, '0')}`);
      } else if (ev.type === 'party-end' && ev.id === partyId) {
        toast('The watch party ended');
        live.current.onEnd();
      }
    });
    return () => {
      stop = true;
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partyId]);

  // leaving the page leaves the party (a reload doesn't: it joins again)
  useEffect(() => {
    if (!partyId) return;
    return () => void leaveParty(partyId);
  }, [partyId]);

  // what happens here goes to the others
  useEffect(() => {
    const el = videoRef.current;
    if (!partyId || !el) return;
    const send = () => {
      if (Date.now() < quietUntil.current || el.readyState < 1) return;
      const a = applied.current;
      if (a) {
        const expect = a.position + (a.playing ? (Date.now() - a.at) / 1000 : 0);
        if (a.playing === !el.paused && Math.abs(el.currentTime - expect) < 1.5) return;
      }
      applied.current = null;
      sendPartyState(partyId, !el.paused, el.currentTime);
    };
    // a new video (another server, another episode) loads quietly
    const loading = () => quiet(60_000);
    const ready = () => {
      quiet();
      if (pending.current) apply(pending.current.state, pending.current.got);
    };
    el.addEventListener('play', send);
    el.addEventListener('pause', send);
    el.addEventListener('seeked', send);
    el.addEventListener('loadstart', loading);
    el.addEventListener('loadedmetadata', ready);
    return () => {
      el.removeEventListener('play', send);
      el.removeEventListener('pause', send);
      el.removeEventListener('seeked', send);
      el.removeEventListener('loadstart', loading);
      el.removeEventListener('loadedmetadata', ready);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partyId, videoRef.current]);

  // another episode picked here: everyone moves to it
  useEffect(() => {
    if (!partyId || !episode) return;
    const was = lastUrl.current;
    lastUrl.current = episode.url;
    if (was === null || was === episode.url) return;
    if (expected.current === episode.url) {
      expected.current = null;
      return;
    }
    sendPartyState(partyId, true, 0, { url: episode.url, name: episode.name, number: episode.episodeNumber });
  }, [partyId, episode?.url]);

  return party;
}
