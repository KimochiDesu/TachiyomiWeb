// Badges on a profile (server/badges.mjs): the ones earned; on your own, the others too with how far you are.
import { useEffect, useState } from 'react';
import { getBadges, type Badge } from '../lib/social';

export function Badges({ personId, mine }: { personId: string; mine: boolean }) {
  const [list, setList] = useState<Badge[]>([]);
  useEffect(() => {
    let live = true;
    setList([]);
    // an older server has none
    getBadges(personId).then((l) => live && setList(l), () => {});
    return () => {
      live = false;
    };
  }, [personId]);
  const shown = list.filter((b) => mine || b.level);
  if (!shown.length) return null;
  return (
    <ul className="profile-badges" aria-label="Badges">
      {shown.map((b) => (
        <li key={b.id} className={b.level ? 'badge-item' : 'badge-item locked'}>
          <svg viewBox="0 0 64 64" aria-hidden>
            {b.art.map(([d, fill, opacity], i) => (
              <path key={i} d={d} fill={fill} fillOpacity={opacity} />
            ))}
          </svg>
          <b>{b.name}</b>
          <span className="small-text">
            {(b.level ? b.levels[b.level - 1] : b.levels[0]).toLocaleString()} {b.what}
          </span>
          {mine && b.next && (
            <span className="small-text muted">
              {b.have.toLocaleString()} of {b.next.toLocaleString()}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
