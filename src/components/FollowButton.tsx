import { useEffect, useState } from 'react';
import { followStore, loadFollows, setFollow } from '../lib/follows';
import { errorMessage, toast } from '../lib/store';
import { Icon } from './ui';

/** Tells you when the author has something new. Hidden on a server that can't. */
export function FollowButton({ name, title }: { name: string; title: string }) {
  const list = followStore.use();
  const [busy, setBusy] = useState(false);
  useEffect(() => void (list || loadFollows().catch(() => {})), []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list) return null;
  const on = list.some((x) => x.name.toLowerCase() === name.toLowerCase());
  return (
    <button
      className={`btn small ${on ? 'filled' : 'tonal'}`}
      aria-pressed={on}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        setFollow(name, title, !on)
          .then(() => toast(on ? `You don't follow ${name} any more` : `You'll hear when ${name} has something new`), (e) => toast(errorMessage(e)))
          .finally(() => setBusy(false));
      }}
    >
      <Icon name={on ? 'notifications_active' : 'person_add'} filled={on} /> {on ? 'Following' : 'Follow'}
    </button>
  );
}
