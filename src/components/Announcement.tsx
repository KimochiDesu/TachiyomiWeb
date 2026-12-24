// What the admins have to say to everyone, on top of every page until it's closed; and where they write it.
import { useEffect, useState } from 'react';
import { announce, closeAnnouncement, getAnnouncement, personById, personName, useSocial } from '../lib/social';
import { errorMessage, toast } from '../lib/store';
import { Icon, IconButton } from './ui';

export function AnnouncementBar() {
  const { announcement: a, open } = useSocial();
  // a conversation takes the whole height: it waits for the next page
  if (!a || open) return null;
  return (
    <div className="announcement" role="status">
      <Icon name="campaign" />
      <div>
        <div style={{ whiteSpace: 'pre-line' }}>{a.text}</div>
        <div className="small-text">{personName(personById(a.by))}</div>
      </div>
      <IconButton icon="close" label="Close the announcement" onClick={() => closeAnnouncement(a.id)} />
    </div>
  );
}

export function AnnouncementEditor() {
  const [now, setNow] = useState<{ text: string; closed: number; people: number } | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => getAnnouncement().then(setNow, () => {});
  useEffect(() => void load(), []);
  const save = async (t: string) => {
    setBusy(true);
    try {
      await announce(t);
      setText('');
      await load();
      toast(t ? 'Everyone sees it now' : 'Taken down');
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ padding: '8px 16px' }}>
      {now?.text && (
        <>
          <p style={{ margin: '0 0 4px', whiteSpace: 'pre-line' }}>{now.text}</p>
          <p className="muted small-text" style={{ margin: '0 0 12px' }}>
            On every page now · closed by {now.closed} of {now.people}
          </p>
        </>
      )}
      <textarea className="textfield" style={{ width: '100%', resize: 'vertical' }} rows={2} maxLength={500} placeholder="The server restarts tonight at 22:00…" aria-label="Announcement" value={text} onChange={(e) => setText(e.target.value)} />
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
        {now?.text && (
          <button className="btn text" disabled={busy} onClick={() => save('')}>
            Take down
          </button>
        )}
        <button className="btn tonal" disabled={busy || !text.trim()} onClick={() => save(text)}>
          {now?.text ? 'Replace it' : 'Publish'}
        </button>
      </div>
    </div>
  );
}
