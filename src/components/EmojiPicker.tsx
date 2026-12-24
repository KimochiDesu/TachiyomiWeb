// Social's emoji picker, as on Discord: search, the server's own emojis, recently used, the categories and a skin
// tone. Opens next to the button that opened it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, pageZoom, Spinner } from './ui';
import { getSkin, recentEmoji, rememberEmoji, searchEmoji, setSkin, useEmojiData, withSkin } from '../lib/emoji';
import { addEmoji, emojiUrl, useSocial, type CustomEmoji } from '../lib/social';
import { errorMessage, toast } from '../lib/store';

const GROUP_ICONS = ['mood', 'emoji_people', '', 'pets', 'lunch_dining', 'directions_car', 'sports_soccer', 'lightbulb', 'emoji_symbols', 'flag'];
const SKINS = ['✋', '✋🏻', '✋🏼', '✋🏽', '✋🏾', '✋🏿'];

/** An emoji as text, or the server's own :name: as its picture. */
export function EmojiGlyph({ emoji, size = 22 }: { emoji: string; size?: number }) {
  const custom = /^:([a-z0-9_]{2,32}):$/.exec(emoji);
  if (custom) {
    const src = emojiUrl(custom[1]);
    return src ? <img className="custom-emoji" src={src} alt={emoji} title={emoji} style={{ width: size, height: size }} /> : <span>{emoji}</span>;
  }
  return <span style={{ fontSize: size * 0.9, lineHeight: 1 }}>{emoji}</span>;
}

export function EmojiPicker({ anchor, onPick, onClose, keepOpen }: { anchor: DOMRect; onPick: (emoji: string) => void; onClose: () => void; keepOpen?: boolean }) {
  const d = useEmojiData();
  const s = useSocial();
  const ref = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [skin, setSkinState] = useState(getSkin());
  const [skinOpen, setSkinOpen] = useState(false);
  const [hover, setHover] = useState<{ emoji: string; label: string } | null>(null);
  const [pos, setPos] = useState({ left: -999, top: -999 });
  // admins: a new emoji of the server, right here
  const [adding, setAdding] = useState<{ file: File; url: string; name: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const saveEmoji = async () => {
    if (!adding || !/^[a-z0-9_]{2,32}$/.test(adding.name)) return;
    setSaving(true);
    try {
      await addEmoji(adding.name, adding.file);
      toast(`Added :${adding.name}:`);
      URL.revokeObjectURL(adding.url);
      setAdding(null);
      setQ('');
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  useLayoutEffect(() => {
    const el = ref.current!;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    // above the button when there's room, else below
    const z = pageZoom();
    let top = anchor.top / z - h - 6;
    if (top < 8) top = Math.min(anchor.bottom / z + 6, window.innerHeight / z - h - 8);
    const left = Math.max(8, Math.min(anchor.right / z - w, window.innerWidth / z - w - 8));
    setPos({ left, top: Math.max(8, top) });
  }, [anchor]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const pick = (emoji: string) => {
    rememberEmoji(emoji);
    onPick(emoji);
    if (!keepOpen) onClose();
  };

  const sections = useMemo(() => {
    if (!d) return [];
    const out: { id: string; title: string; items: { emoji: string; label: string; custom?: CustomEmoji }[] }[] = [];
    const recent = recentEmoji();
    if (recent.length) out.push({ id: 'recent', title: 'Recently used', items: recent.map((e) => ({ emoji: e, label: e })) });
    if (s.emojis.length) out.push({ id: 'server', title: 'This server', items: s.emojis.map((c) => ({ emoji: `:${c.name}:`, label: `:${c.name}:`, custom: c })) });
    d.groups.forEach((g, i) => {
      if (!g) return;
      out.push({
        id: `g${i}`,
        title: g,
        items: d.list.filter((e) => e.group === i).map((e) => ({ emoji: withSkin(e, skin), label: `:${e.codes[0] ?? e.name.replace(/\W+/g, '_')}:` })),
      });
    });
    return out;
  }, [d, s.emojis, skin]);

  const results = d && q.trim() ? searchEmoji(d, q, s.emojis, 200) : null;

  return createPortal(
    <>
      <div className="menu-backdrop" onClick={onClose} />
      <div className="emoji-picker" ref={ref} style={pos} role="dialog" aria-label="Emoji">
        <div className="emoji-picker-top">
          <input
            className="textfield emoji-search"
            autoFocus
            placeholder="Find the perfect emoji"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results?.[0]) {
                e.preventDefault();
                pick(results[0].emoji);
              }
            }}
          />
          <div className="emoji-skin">
            <button type="button" className="emoji-skin-button" title="Skin tone" onClick={() => setSkinOpen((o) => !o)}>
              {SKINS[skin]}
            </button>
            {skinOpen && (
              <div className="emoji-skin-list">
                {SKINS.map((h, i) => (
                  <button
                    type="button"
                    key={h}
                    className={i === skin ? 'selected' : ''}
                    onClick={() => {
                      setSkin(i);
                      setSkinState(i);
                      setSkinOpen(false);
                    }}
                  >
                    {h}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {!results && (
          <div className="emoji-tabs">
            {sections.map((sec) => (
              <button
                type="button"
                key={sec.id}
                title={sec.title}
                onClick={() => grid.current?.querySelector(`[data-section="${sec.id}"]`)?.scrollIntoView({ block: 'start' })}
              >
                <Icon name={sec.id === 'recent' ? 'schedule' : sec.id === 'server' ? 'dns' : GROUP_ICONS[Number(sec.id.slice(1))]} />
              </button>
            ))}
          </div>
        )}
        <div className="emoji-grid-scroll" ref={grid}>
          {!d ? (
            <div className="center" style={{ padding: 24 }}>
              <Spinner />
            </div>
          ) : results ? (
            results.length ? (
              <div className="emoji-grid">
                {results.map((r) => (
                  <EmojiCell key={r.emoji} emoji={r.emoji} label={r.label} onPick={pick} onHover={setHover} />
                ))}
              </div>
            ) : (
              <p className="muted center" style={{ padding: 24 }}>
                No emoji for “{q}”
              </p>
            )
          ) : (
            sections.map((sec) => (
              <div key={sec.id} data-section={sec.id}>
                <div className="emoji-section-title">{sec.title}</div>
                <div className="emoji-grid">
                  {sec.items.map((it, i) => (
                    <EmojiCell key={`${it.emoji}-${i}`} emoji={it.emoji} label={it.label} onPick={pick} onHover={setHover} />
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
        {adding && (
          <div className="emoji-adding">
            <img src={adding.url} alt="" />
            <input
              className="textfield"
              autoFocus
              aria-label="Emoji name"
              placeholder="name"
              value={adding.name}
              maxLength={32}
              onChange={(e) => setAdding({ ...adding, name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  saveEmoji();
                }
              }}
            />
            <button type="button" className="btn filled small" disabled={saving || !/^[a-z0-9_]{2,32}$/.test(adding.name)} onClick={saveEmoji}>
              Add
            </button>
            <button type="button" className="btn text small" onClick={() => setAdding(null)}>
              Cancel
            </button>
          </div>
        )}
        <div className="emoji-footer">
          {s.admin && !hover && !adding && (
            <label className="btn tonal small emoji-add-button">
              <Icon name="add_reaction" /> Add emoji
              <input
                type="file"
                hidden
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  const name = f.name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
                  setAdding({ file: f, url: URL.createObjectURL(f), name: name.length >= 2 ? name : '' });
                }}
              />
            </label>
          )}
          {hover ? (
            <>
              <EmojiGlyph emoji={hover.emoji} size={24} />
              <span>{hover.label}</span>
            </>
          ) : (
            !s.admin && <span className="muted">Type :name: in a message for an emoji</span>
          )}
        </div>
      </div>
    </>,
    document.body,
  );
}

function EmojiCell({ emoji, label, onPick, onHover }: { emoji: string; label: string; onPick: (e: string) => void; onHover: (h: { emoji: string; label: string } | null) => void }) {
  return (
    <button type="button" className="emoji-cell" title={label} aria-label={label} onClick={() => onPick(emoji)} onMouseEnter={() => onHover({ emoji, label })} onFocus={() => onHover({ emoji, label })}>
      <EmojiGlyph emoji={emoji} size={28} />
    </button>
  );
}
