// Sends a message on to other conversations: its words and its picture, without who wrote it.
import { useState } from 'react';
import { EVERYONE, forwardMessage, messagePreview, personName, useSocial, type Message } from '../lib/social';
import { errorMessage, toast } from '../lib/store';
import { CheckRow, Dialog } from './ui';

export function ForwardDialog({ m, withId, onClose }: { m: Message; withId: string; onClose: () => void }) {
  const s = useSocial();
  const [to, setTo] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const places = [
    { id: EVERYONE, name: 'Everyone', sub: 'Everyone on this server' },
    ...s.groups.map((g) => ({ id: g.id, name: g.name, sub: `Group of ${g.members.length}` })),
    ...s.people.filter((p) => p.id !== s.me).map((p) => ({ id: p.id, name: personName(p), sub: `@${p.name}` })),
  ].filter((p) => p.id !== withId);
  const send = async () => {
    setBusy(true);
    let left = to;
    try {
      for (const id of to) {
        await forwardMessage(withId, m.id, id);
        left = left.filter((x) => x !== id);
      }
      toast('Forwarded');
      onClose();
    } catch (e) {
      // the ones it reached aren't sent it again
      setTo(left);
      toast(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Forward to"
      flush
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button className="btn text" disabled={busy || !to.length} onClick={send}>
            Send
          </button>
        </>
      }
    >
      <div className="share-note" style={{ margin: '0 24px 8px' }}>
        “{messagePreview(m).slice(0, 200)}”
      </div>
      {places.map((p) => (
        <CheckRow key={p.id} label={p.name} sub={p.sub} checked={to.includes(p.id)} onChange={(v) => setTo(v ? [...to, p.id] : to.filter((x) => x !== p.id))} />
      ))}
    </Dialog>
  );
}
