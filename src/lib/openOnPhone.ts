// "Open on your phone": the server keeps the series until the app, or this site on a phone, is open next; that one takes
// it and shows it, once. After that it starts where it always does.
import { openListeners, sendOpen, socialStore, takeOpen, type SharedSeries } from './social';
import { errorMessage, toast } from './store';

const onPhone = () => /Android.*Mobile|iPhone|iPod/.test(navigator.userAgent);
export const canOpenOnPhone = () => socialStore.get().available && !onPhone();

export function openOnPhone(series: SharedSeries) {
  sendOpen(series).then(
    () => toast('Sent: your phone opens it now, or when you next open the app there', undefined, 6000),
    (e) => toast(errorMessage(e)),
  );
}

/** On a phone: goes to the series that was sent, when there's one. Returns what stops it. */
export function takeOnPhone(go: (to: string) => void) {
  if (!onPhone()) return;
  const take = async () => {
    if (document.visibilityState !== 'visible') return;
    const { series: s } = await takeOpen().catch(() => ({ series: null }));
    if (!s) return;
    const q = new URLSearchParams({ kind: s.kind ?? 'manga', source: s.sourceId, url: s.url, title: s.title });
    if (s.thumbnailUrl) q.set('thumb', s.thumbnailUrl);
    go(`/series/open?${q}`);
  };
  const back = () => void (socialStore.get().available && take());
  openListeners.add(take);
  document.addEventListener('visibilitychange', back);
  return () => {
    openListeners.delete(take);
    document.removeEventListener('visibilitychange', back);
  };
}
