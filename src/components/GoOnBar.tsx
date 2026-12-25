// On top of the libraries: go on with what was just open on another device.
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { loadGoOn, openedHere } from '../lib/goOn';
import { Icon, IconButton } from './ui';

const ago = (at: number) => {
  const min = Math.max(1, Math.round((Date.now() - at) / 60e3));
  return min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
};

export function GoOnBar() {
  const nav = useNavigate();
  const [closed, setClosed] = useState('');
  const x = useLiveQuery(loadGoOn, []);
  if (!x || closed === x.id) return null;
  return (
    <div className="go-on">
      <Icon name="devices" />
      <div className="body">
        <div className="ellipsis">{x.title}</div>
        <div className="secondary-text small-text ellipsis">
          {x.part} · on another device, {ago(x.at)}
        </div>
      </div>
      <button className="btn filled small" onClick={() => nav(x.to)}>
        Go on here
      </button>
      <IconButton
        icon="close"
        label="Not now"
        onClick={() => {
          // as if it was opened here: it doesn't come back
          openedHere(x.id);
          setClosed(x.id);
        }}
      />
    </div>
  );
}
