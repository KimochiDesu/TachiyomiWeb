// "This page" in the reader: bookmark it, save the picture, or send it (to a chat here, or with the device's own share).
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db, pageId, type Chapter } from '../db';
import { accountStore } from '../lib/account';
import { pageFileName, pageBlob, shareableBlob } from '../lib/pageImage';
import { sendMessage, uploadImage } from '../lib/social';
import { errorMessage, toast } from '../lib/store';
import { ShareDialog } from './ShareDialog';
import { Icon, Sheet, Spinner } from './ui';

export function PageSheet({
  title,
  chapter,
  pages,
  choices,
  onMark,
  onClose,
}: {
  title: string;
  chapter: Chapter;
  pages: string[];
  /** the pages on screen: two with double pages */
  choices: number[];
  onMark: (page: number) => Promise<void>;
  onClose: () => void;
}) {
  const [page, setPage] = useState(choices[0]);
  const [busy, setBusy] = useState('');
  const [sending, setSending] = useState(false);
  const { me } = accountStore.use();
  const marked = useLiveQuery(async () => !!(await db.pageMarks.get(pageId(chapter.id, page))), [chapter.id, page]);
  const run = (what: string, work: () => Promise<unknown>) => async () => {
    if (busy) return;
    setBusy(what);
    try {
      await work();
      onClose();
    } catch (e) {
      // closing the device's share screen isn't an error
      if ((e as Error)?.name !== 'AbortError') toast(errorMessage(e));
      setBusy('');
    }
  };
  const save = async () => {
    const [blob, { downloadBlob }] = await Promise.all([pageBlob(pages[page]), import('../lib/backup')]);
    downloadBlob(blob, pageFileName(title, chapter.name, page, blob.type));
  };
  const share = async () => {
    const blob = await shareableBlob(pages[page]);
    await navigator.share({ files: [new File([blob], pageFileName(title, chapter.name, page, blob.type), { type: blob.type })] });
  };
  const canShare = !!navigator.canShare?.({ files: [new File([''], 'page.jpg', { type: 'image/jpeg' })] });
  if (sending)
    return (
      <ShareDialog
        items={[]}
        onClose={onClose}
        invite={{
          title: `Send page ${page + 1}`,
          action: 'Send',
          placeholder: 'Add a message (optional)',
          everyone: true,
          send: async (to, note) => {
            const image = await uploadImage(await shareableBlob(pages[page]));
            const from = `${title} · ${chapter.name} · page ${page + 1}`;
            for (const id of to) await sendMessage(id, note ? `${note}\n${from}` : from, image);
            toast('Page sent');
          },
        }}
      />
    );
  const row = (icon: string, label: string, onClick: () => void, sub?: string) => (
    <button className="row" style={{ width: '100%', textAlign: 'left' }} disabled={!!busy} onClick={onClick}>
      {busy === label ? <Spinner small /> : <Icon name={icon} className="lead" />}
      <div className="body">
        <div className="primary-text">{label}</div>
        {sub && <div className="secondary-text wrap">{sub}</div>}
      </div>
    </button>
  );
  return (
    <Sheet onClose={onClose}>
      <div className="list-header">{choices.length > 1 ? 'Which page' : `Page ${page + 1}`}</div>
      {choices.length > 1 && (
        <div className="chip-row">
          {choices.map((i) => (
            <button key={i} className={`chip${i === page ? ' selected' : ''}`} onClick={() => setPage(i)}>
              Page {i + 1}
            </button>
          ))}
        </div>
      )}
      {row(marked ? 'bookmark_remove' : 'bookmark_add', marked ? 'Remove page bookmark' : 'Bookmark this page', run('mark', () => onMark(page)), 'Kept under More → Page bookmarks, on all your devices')}
      {row('download', 'Save picture', run('Save picture', save))}
      {me && row('forum', 'Send in a chat', () => setSending(true), 'To people on this server')}
      {canShare && row('share', 'Share…', run('Share…', share))}
    </Sheet>
  );
}
