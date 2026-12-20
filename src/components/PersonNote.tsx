import { useEffect, useRef, useState } from 'react';
import { setNote, useSocial } from '../lib/social';
import { errorMessage } from '../lib/store';

const MAX = 2000;

/** Your private note about someone: saved as you type (and when you leave the field), seen only by you. */
export function PersonNote({ personId, autoFocus }: { personId: string; autoFocus?: boolean }) {
  const saved = useSocial().notes[personId] ?? '';
  const [text, setText] = useState(saved);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | string>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const latest = useRef(text);
  latest.current = text;
  const editing = useRef(false);

  // a change from another tab or device shows here unless you're typing
  useEffect(() => {
    if (!editing.current) setText(saved);
  }, [saved]);

  const save = async () => {
    clearTimeout(timer.current);
    const value = latest.current.trim();
    if (value === (saved ?? '').trim()) return;
    setState('saving');
    try {
      await setNote(personId, value);
      setState('saved');
    } catch (e) {
      setState(errorMessage(e));
    }
  };
  // whatever is typed when the field goes away is kept
  useEffect(() => () => void (latest.current.trim() !== saved.trim() && setNote(personId, latest.current.trim()).catch(() => {})), [personId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <label className="person-note">
      <span className="person-note-label">
        Note <span className="secondary-text">· only you can see it</span>
        <span className="secondary-text person-note-state">
          {state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : state === 'idle' ? '' : state}
        </span>
      </span>
      <textarea
        value={text}
        maxLength={MAX}
        rows={3}
        autoFocus={autoFocus}
        placeholder="Add a note about this person"
        onFocus={() => (editing.current = true)}
        onChange={(e) => {
          setText(e.target.value);
          setState('idle');
          clearTimeout(timer.current);
          timer.current = setTimeout(save, 800);
        }}
        onBlur={() => {
          editing.current = false;
          save();
        }}
        onClick={(e) => e.stopPropagation()}
      />
    </label>
  );
}
