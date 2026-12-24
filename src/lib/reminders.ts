// "Tell me when it airs" (server/reminders.mjs): which anime you're told about, on all your devices.
import { errorMessage, createStore, toast } from './store';
import type { Show } from './anilist';
import { enablePush, getServerUpdates, pushEnabledHere, pushSupported } from './serverUpdates';

export type Reminder = Pick<Show, 'id' | 'title' | 'cover' | 'url' | 'names' | 'next'>;
/** null: not asked yet (or a server without them) */
export const reminderStore = createStore<Reminder[] | null>(null);

async function call(body?: unknown) {
  const r = await fetch('/__reminders', body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const data = await r.json().catch(() => ({ error: "This server can't do reminders" }));
  if (!r.ok || data.error) throw new Error(data.error ?? `HTTP ${r.status}`);
  reminderStore.set(data.items);
}
export const loadReminders = () => call().catch(() => {});

/** On: also asks for notifications on this device when they're off, or there'd be nothing to tell you with. */
export async function setReminder(show: Pick<Show, 'id' | 'title'>, on: boolean) {
  try {
    await call({ id: show.id, on });
    if (!on) return toast(`No more reminders for ${show.title}`);
    let here = await pushEnabledHere();
    if (!here && pushSupported()) {
      const u = await getServerUpdates();
      if (u?.pushKey) here = await enablePush(u.pushKey).then(() => true, () => false);
    }
    toast(here ? `You'll be told when each episode of ${show.title} airs` : `Reminder set, but notifications are off on this device: turn them on in Settings → Library`, undefined, 6000);
  } catch (e) {
    toast(errorMessage(e));
  }
}
