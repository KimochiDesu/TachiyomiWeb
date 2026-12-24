// The reader's and the player's keys, each changed by pressing another one.
import { useEffect, useState } from 'react';
import { ACTIONS, keyOf, keyProblem, withKey, type KeyScope } from '../lib/keys';
import { toast } from '../lib/store';
import { setSettings, useSettings } from '../settings';
import { Dialog } from './ui';

export function KeyList({ scope }: { scope: KeyScope }) {
  const { keys } = useSettings();
  const [asking, setAsking] = useState<string | null>(null);
  useEffect(() => {
    if (asking === null) return;
    const onKey = (e: KeyboardEvent) => {
      // Tab still moves on, Ctrl+… stays the browser's
      if (e.key === 'Shift' || e.key === 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key !== 'Escape') {
        const problem = keyProblem(scope, asking, e.key, keys);
        if (problem) return toast(problem);
        setSettings({ keys: withKey(keys, scope, asking, e.key) });
      }
      setAsking(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [asking, scope, keys]);
  return (
    <>
      {ACTIONS[scope].map(([usual, what]) => {
        const key = keyOf(scope, usual, keys);
        return (
          <div key={usual} className="key-row">
            <button type="button" className={`key-cap${asking === usual ? ' asking' : ''}`} aria-label={`${what}: ${key}. Change it`} onClick={() => setAsking(asking === usual ? null : usual)} onBlur={() => setAsking(null)}>
              {asking === usual ? 'Press a key' : key === key.toLowerCase() ? key.toUpperCase() : `Shift + ${key}`}
            </button>
            <span>{what}</span>
            {key !== usual && (
              <button type="button" className="btn small text" onClick={() => {
                  const problem = keyProblem(scope, usual, usual, keys);
                  if (problem) toast(problem);
                  else setSettings({ keys: withKey(keys, scope, usual, usual) });
                }}>
                Undo
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const { keys } = useSettings();
  return (
    <Dialog
      title="Your own shortcuts"
      onClose={onClose}
      actions={
        <>
          {Object.keys(keys).length > 0 && (
            <button className="btn text" style={{ marginRight: 'auto' }} onClick={() => setSettings({ keys: {} })}>
              Use the usual ones
            </button>
          )}
          <button className="btn text" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Press a key here, then the one you want instead. Kept in this browser.
      </p>
      <div className="field-label">Reader</div>
      <KeyList scope="reader" />
      <div className="field-label" style={{ marginTop: 16 }}>
        Player
      </div>
      <KeyList scope="player" />
    </Dialog>
  );
}
