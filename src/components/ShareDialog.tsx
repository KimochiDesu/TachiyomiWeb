import { useEffect, useState } from 'react';
import { errorMessage, toast } from '../lib/store';
import { EVERYONE, lastSeenText, loadSocial, onlineText, personName, shareSeries, useSocial, type SharedSeries } from '../lib/social';
import { Avatar } from '../screens/AccountSettings';
import { Dialog, Icon, Spinner } from './ui';

/** Send series to other accounts on this server: they show up under Social → For you for them. */
export function ShareDialog({
  items,
  onClose,
  onSent,
  invite,
}: {
  items: SharedSeries[];
  onClose: () => void;
  onSent?: () => void;
  /** pick people for something else (a watch party) instead of sending the series */
  invite?: {
    title: string;
    action: string;
    placeholder?: string;
    /** offers the chat with everyone too */
    everyone?: boolean;
    /** people already picked */
    chosen?: string[];
    send: (to: string[], note: string) => Promise<void>;
  };
}) {
  const s = useSocial();
  const [chosen, setChosen] = useState<Set<string>>(new Set(invite?.chosen));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    loadSocial();
  }, []);
  const others = s.people.filter((p) => p.id !== s.me).sort((a, b) => Number(b.online) - Number(a.online) || personName(a).localeCompare(personName(b)));
  const toggle = (id: string) =>
    setChosen((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const send = async () => {
    setBusy(true);
    setError('');
    try {
      if (invite) {
        await invite.send([...chosen], note.trim());
        onClose();
        return;
      }
      await shareSeries([...chosen], items, note);
      const names = others.filter((p) => chosen.has(p.id)).map(personName);
      toast(`Sent ${items.length === 1 ? items[0].title : `${items.length} series`} to ${names.length === 1 ? names[0] : `${names.length} people`}`);
      onSent?.();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  const title = invite ? invite.title : items.length === 1 ? `Share “${items[0].title}”` : `Share ${items.length} series`;
  return (
    <Dialog
      title={title}
      flush
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button className="btn text" disabled={busy || !chosen.size} onClick={send}>
            {invite ? invite.action : 'Send'}
          </button>
        </>
      }
    >
      {!s.loaded ? (
        <div className="center" style={{ padding: 24 }}>
          <Spinner />
        </div>
      ) : !s.available ? (
        <p className="muted" style={{ padding: '0 24px' }}>
          Sharing needs accounts on this server.
        </p>
      ) : !others.length ? (
        <p className="muted" style={{ padding: '0 24px' }}>
          You're the only account on this server. An admin can add more under Settings → Account.
        </p>
      ) : (
        <>
          <div className="list">
            {invite?.everyone && (
              <div className="row" role="checkbox" aria-checked={chosen.has(EVERYONE)} onClick={() => toggle(EVERYONE)}>
                <span className="everyone-icon">
                  <Icon name="groups" />
                </span>
                <div className="body">
                  <div className="primary-text">Everyone</div>
                  <div className="secondary-text">The chat with everyone on this server</div>
                </div>
                <Icon
                  name={chosen.has(EVERYONE) ? 'check_box' : 'check_box_outline_blank'}
                  filled={chosen.has(EVERYONE)}
                  className={chosen.has(EVERYONE) ? 'check-icon' : undefined}
                />
              </div>
            )}
            {others.map((p) => (
              <div key={p.id} className="row" role="checkbox" aria-checked={chosen.has(p.id)} onClick={() => toggle(p.id)}>
                <span style={{ position: 'relative', display: 'inline-flex' }}>
                  <Avatar user={p} size={36} />
                  {p.online && <span className="online-dot" title={onlineText(p)} />}
                </span>
                <div className="body">
                  <div className="primary-text">{personName(p)}</div>
                  <div className="secondary-text">{lastSeenText(p)}</div>
                </div>
                <Icon name={chosen.has(p.id) ? 'check_box' : 'check_box_outline_blank'} filled={chosen.has(p.id)} className={chosen.has(p.id) ? 'check-icon' : undefined} />
              </div>
            ))}
          </div>
          <div style={{ padding: '8px 24px 0' }}>
            <textarea
              className="textfield"
              rows={2}
              maxLength={invite ? 200 : 500}
              placeholder={invite ? (invite.placeholder ?? 'Add a message (optional): "starting in 5!"') : 'Add a note (optional)'}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              style={{ width: '100%', resize: 'vertical', fontFamily: 'inherit' }}
            />
            {error && <div className="error-text">{error}</div>}
          </div>
        </>
      )}
    </Dialog>
  );
}
