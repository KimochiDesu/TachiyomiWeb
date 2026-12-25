import { hasRule } from '../lib/categoryRules';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { db, type Manga } from '../db';
import { useImageSrc } from '../lib/images';
import { setFavorite } from '../lib/library';
import { toast } from '../lib/store';
import { getSettings, type DisplayMode } from '../settings';
import { CheckRow, Dialog, Icon, useLongPress } from './ui';
import { DuplicateDialog, findLibraryDuplicates } from './DuplicateDialog';

export function Cover({ src, alt, className, onBroken }: { src?: string; alt?: string; className?: string; onBroken?: () => void }) {
  const resolved = useImageSrc(src);
  const [failed, setFailed] = useState<string | undefined>();
  const broken = !resolved || failed === resolved;
  return (
    <div className={className ?? 'cover'}>
      {!broken && <img src={resolved} alt={alt ?? ''} loading="lazy" decoding="async" draggable={false} onError={() => (setFailed(resolved), onBroken?.())} />}
      {broken && (
        <div className="placeholder">
          <Icon name="image" />
        </div>
      )}
    </div>
  );
}

export interface CardBadge {
  text: string;
  kind: 'unread' | 'dl' | 'local' | 'lang' | 'lib';
}

export function MangaCard({
  title,
  cover,
  mode,
  badges = [],
  selected,
  dim,
  onClick,
  onLongPress,
  onContinue,
  onCoverBroken,
  subtitle,
}: {
  title: string;
  cover?: string;
  mode: DisplayMode;
  badges?: CardBadge[];
  selected?: boolean;
  dim?: boolean;
  onClick: (e: React.MouseEvent) => void;
  onLongPress?: () => void;
  onContinue?: () => void;
  /** the cover didn't load */
  onCoverBroken?: () => void;
  subtitle?: ReactNode;
}) {
  const press = useLongPress(onLongPress ?? (onClick as () => void), onClick);
  const badgeEl = badges.length > 0 && (
    <div className="badges">
      {badges.map((b) => (
        <span key={b.kind + b.text} className={`badge ${b.kind}`}>
          {b.text}
        </span>
      ))}
    </div>
  );
  const continueEl = onContinue && (
    <button
      className="continue-btn"
      title="Continue reading"
      onClick={(e) => {
        e.stopPropagation();
        onContinue();
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <Icon name="play_arrow" filled />
    </button>
  );

  if (mode === 'list') {
    return (
      <div className={`row${selected ? ' selected' : ''}${dim ? ' dim' : ''}`} {...press} role="button" tabIndex={0}>
        <Cover src={cover} className="thumb cover" onBroken={onCoverBroken} />
        <div className="body">
          <div className="primary-text">{title}</div>
          {subtitle && <div className="secondary-text">{subtitle}</div>}
        </div>
        <div className="badges" style={{ position: 'static' }}>
          {badges.map((b) => (
            <span key={b.kind + b.text} className={`badge ${b.kind}`}>
              {b.text}
            </span>
          ))}
        </div>
        {onContinue && (
          <button
            className="icon-btn"
            title="Continue reading"
            onClick={(e) => {
              e.stopPropagation();
              onContinue();
            }}
          >
            <Icon name="play_arrow" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={`card${selected ? ' selected' : ''}${dim ? ' in-library' : ''}`} {...press} role="button" tabIndex={0} title={title}>
      <div className="cover" style={{ position: 'relative' }}>
        <Cover src={cover} alt={title} onBroken={onCoverBroken} />
        {badgeEl}
        {mode === 'compact' && <div className="gradient-title">{title}</div>}
        {continueEl}
      </div>
      {mode === 'comfortable' && <div className="below-title">{title}</div>}
      {selected && <Icon name="check_circle" filled className="check" />}
    </div>
  );
}

export function MangaGrid({ mode, columns, children }: { mode: DisplayMode; columns?: number; children: ReactNode }) {
  if (mode === 'list') return <div className="list">{children}</div>;
  return (
    <div className={`grid${columns ? ' cols' : ''}`} style={columns ? ({ '--cols': columns } as React.CSSProperties) : undefined}>
      {children}
    </div>
  );
}

export function CategoryPickerDialog({
  title = 'Set categories',
  initial,
  onConfirm,
  onClose,
  anime = false,
}: {
  title?: string;
  initial: number[];
  onConfirm: (ids: number[]) => void;
  onClose: () => void;
  /** the anime library's categories */
  anime?: boolean;
}) {
  const categories = useLiveQuery(() => (anime ? db.animeCategories : db.categories).orderBy('order').toArray(), [anime]) ?? [];
  const [sel, setSel] = useState<number[]>(initial);
  return (
    <Dialog
      title={title}
      small
      flush
      onClose={onClose}
      actions={
        <>
          <Link to={anime ? '/anime/categories' : '/more/categories'} className="btn text" style={{ marginRight: 'auto' }} onClick={onClose}>
            Edit
          </Link>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn text"
            onClick={() => {
              onConfirm(sel);
              onClose();
            }}
          >
            OK
          </button>
        </>
      }
    >
      {categories.length === 0 && <p style={{ padding: '0 24px' }}>You have no categories. Tap Edit to create one for organizing your library.</p>}
      {categories.map((c) => (
        <CheckRow
          key={c.id}
          label={c.name}
          sub={hasRule(c.rule) ? 'Fills itself' : undefined}
          checked={sel.includes(c.id!)}
          onChange={(v) => !hasRule(c.rule) && setSel(v ? [...sel, c.id!] : sel.filter((x) => x !== c.id))}
        />
      ))}
    </Dialog>
  );
}

/** Add/remove library entry with Tachiyomi's category behaviour. */
export function useFavoriteToggle() {
  const [pending, setPending] = useState<Manga | null>(null);
  const [dupes, setDupes] = useState<{ manga: Manga; existing: Manga[] } | null>(null);
  const toggle = async (m: Manga, checkDuplicates = true) => {
    if (m.favorite) {
      await setFavorite(m, false);
      toast('Removed from library', { label: 'Undo', run: () => setFavorite(m, true, m.categories) });
      return;
    }
    if (checkDuplicates) {
      const existing = await findLibraryDuplicates(m);
      if (existing.length) return setDupes({ manga: m, existing });
    }
    const cats = await db.categories.count();
    const def = getSettings().defaultCategory;
    if (cats === 0 || def === 0) {
      await setFavorite(m, true, []);
      toast('Added to library');
    } else if (def > 0 && (await db.categories.get(def))) {
      await setFavorite(m, true, [def]);
      toast('Added to library');
    } else {
      setPending(m);
    }
  };
  const dialog = dupes ? (
    <DuplicateDialog manga={dupes.manga} existing={dupes.existing} onClose={() => setDupes(null)} onAddAnyway={() => toggle(dupes.manga, false)} />
  ) : pending && (
    <CategoryPickerDialog
      title="Add to library"
      initial={[]}
      onClose={() => setPending(null)}
      onConfirm={async (ids) => {
        await setFavorite(pending, true, ids);
        toast('Added to library');
      }}
    />
  );
  return { toggle, dialog };
}
