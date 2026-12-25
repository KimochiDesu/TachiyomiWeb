import { RichText } from './SocialBits';
import { useEffect, useRef, useState } from 'react';
import { onPartyEvent, personById, personName, sendPartyChat, socialStore, type Message } from '../lib/social';
import { errorMessage, toast } from '../lib/store';
import { IconButton } from './ui';

/**
 * Messages among the people in a watch party, under the player. Not kept: they're for the people watching now.
 * New ones also show over the video for a few seconds (full screen too).
 */
export function PartyChat({ partyId }: { partyId: string }) {
  const me = socialStore.use().me;
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMessages([]);
    return onPartyEvent((ev) => {
      if (ev.type !== 'party-chat' || ev.id !== partyId) return;
      setMessages((m) => (m.some((x) => x.id === ev.message.id) ? m : [...m, ev.message].slice(-100)));
    });
  }, [partyId]);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [messages.length]);

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      const message = await sendPartyChat(partyId, t);
      setMessages((m) => (m.some((x) => x.id === message.id) ? m : [...m, message]));
      setText('');
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="party-chat" aria-label="Watch party chat">
      <div className="party-chat-list" ref={list}>
        {!messages.length && <div className="muted small-text">Say something to the people watching with you.</div>}
        {messages.map((m) => (
          <div key={m.id} className={`party-chat-msg${m.from === me ? ' mine' : ''}`}>
            <b>{m.from === me ? 'You' : personName(personById(m.from))}</b> <RichText text={m.text} me={me} mentions={false} />
          </div>
        ))}
      </div>
      <form
        className="party-chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          type="text"
          value={text}
          maxLength={2000}
          placeholder="Message the watch party"
          aria-label="Message the watch party"
          // the player's keys (space, arrows, F) mustn't fire while typing; Escape leaves the box
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') e.currentTarget.blur();
          }}
          onChange={(e) => setText(e.target.value)}
        />
        <IconButton icon="send" label="Send" disabled={!text.trim() || busy} onClick={send} />
      </form>
    </section>
  );
}
