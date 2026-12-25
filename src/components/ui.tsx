import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import type { TriState } from '../db';
import { randomFace } from '../lib/format';
import { toasts } from '../lib/store';

/** How much TV mode enlarges the page: places on the screen are divided by it to get places on the page. */
export const pageZoom = () => Number(getComputedStyle(document.documentElement).zoom) || 1;

export function Icon({ name, filled, className, style }: { name: string; filled?: boolean; className?: string; style?: React.CSSProperties }) {
  return (
    <span className={`material-symbols-rounded${filled ? ' filled' : ''}${className ? ` ${className}` : ''}`} style={style} aria-hidden>
      {name}
    </span>
  );
}

export function IconButton({
  icon,
  label,
  onClick,
  active,
  filled,
  disabled,
  dot,
  style,
  className,
  type,
}: {
  icon: string;
  label: string;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  active?: boolean;
  filled?: boolean;
  disabled?: boolean;
  dot?: boolean;
  style?: React.CSSProperties;
  className?: string;
  /** 'button' inside a form, for one that mustn't send it */
  type?: 'button' | 'submit';
}) {
  return (
    <button type={type} className={`icon-btn${active ? ' active' : ''}${className ? ` ${className}` : ''}`} title={label} aria-label={label} onClick={onClick} disabled={disabled} style={style}>
      <Icon name={icon} filled={filled} />
      {dot && <span className="dot" />}
    </button>
  );
}

export function BackButton({ to, onBack }: { to?: string; onBack?: () => void }) {
  const nav = useNavigate();
  return (
    <IconButton
      icon="arrow_back"
      label="Back"
      onClick={() => (onBack ? onBack() : to ? nav(to) : window.history.length > 1 ? nav(-1) : nav('/'))}
    />
  );
}

export function TopBar({
  title,
  subtitle,
  back,
  backTo,
  onBack,
  actions,
  children,
  raised,
  className,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  back?: boolean;
  backTo?: string;
  /** what Back does, instead of going back in the history (or to backTo) */
  onBack?: () => void;
  actions?: ReactNode;
  children?: ReactNode;
  raised?: boolean;
  className?: string;
}) {
  return (
    <header className={`topbar${raised ? ' raised' : ''}${className ? ` ${className}` : ''}`}>
      {back && <BackButton to={backTo} onBack={onBack} />}
      {children ?? (
        <div className="title" style={back ? { paddingLeft: 4 } : undefined}>
          {title}
          {subtitle && <small>{subtitle}</small>}
        </div>
      )}
      {actions}
    </header>
  );
}

export function SearchBar({
  value,
  onChange,
  onClose,
  onSubmit,
  placeholder = 'Search…',
  autoFocus = true,
}: {
  value: string;
  onChange: (v: string) => void;
  onClose: () => void;
  onSubmit?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  return (
    <>
      <IconButton icon="arrow_back" label="Close search" onClick={onClose} />
      <input
        className="search-field"
        value={value}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onSubmit?.();
          if (e.key === 'Escape') onClose();
        }}
      />
      {value && <IconButton icon="close" label="Clear" onClick={() => onChange('')} />}
    </>
  );
}

// ---------- Menu ----------
export interface MenuItem {
  label: string;
  icon?: string;
  onClick: () => void;
  checked?: boolean;
  hidden?: boolean;
  disabled?: boolean;
}

export function OverflowMenu({ items, icon = 'more_vert', label = 'More options' }: { items: MenuItem[]; icon?: string; label?: string }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  return (
    <>
      <IconButton icon={icon} label={label} onClick={(e) => setAnchor(e.currentTarget.getBoundingClientRect())} />
      {anchor && <Menu anchor={anchor} items={items} onClose={() => setAnchor(null)} />}
    </>
  );
}

export function Menu({ anchor, items, onClose }: { anchor: DOMRect | { x: number; y: number }; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -999, top: -999 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const z = pageZoom();
    let left: number, top: number;
    if ('width' in anchor) {
      left = anchor.right / z - w;
      top = anchor.bottom / z - 8;
    } else {
      left = anchor.x / z;
      top = anchor.y / z;
    }
    left = Math.max(8, Math.min(left, window.innerWidth / z - w - 8));
    top = Math.max(8, Math.min(top, window.innerHeight / z - h - 8));
    setPos({ left, top });
  }, [anchor]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return createPortal(
    <>
      <div className="menu-backdrop" onClick={onClose} onContextMenu={(e) => (e.preventDefault(), onClose())} />
      <div className="menu" ref={ref} style={pos} role="menu">
        {items
          .filter((i) => !i.hidden)
          .map((i) => (
            <button
              key={i.label}
              role="menuitem"
              className={`menu-item${i.checked ? ' checked' : ''}`}
              disabled={i.disabled}
              style={i.disabled ? { opacity: 0.4 } : undefined}
              onClick={() => {
                onClose();
                i.onClick();
              }}
            >
              {i.icon && <Icon name={i.icon} />}
              {i.label}
            </button>
          ))}
      </div>
    </>,
    document.body,
  );
}

// ---------- Dialog / Sheet ----------
export function useEscape(onClose: () => void) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
}

export function Dialog({
  title,
  children,
  actions,
  onClose,
  small,
  flush,
  className,
}: {
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
  small?: boolean;
  flush?: boolean;
  className?: string;
}) {
  useEscape(onClose);
  return createPortal(
    <>
      <div className="scrim" onClick={onClose} />
      <div className={`dialog${small ? ' small' : ''}${className ? ` ${className}` : ''}`} role="dialog" aria-modal>
        {title && <h2>{title}</h2>}
        <div className={`dialog-body${flush ? ' flush' : ''}`}>{children}</div>
        {actions && <div className="actions">{actions}</div>}
      </div>
    </>,
    document.body,
  );
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel = 'OK',
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <Dialog
      title={title}
      small
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn text"
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      {message}
      {children}
    </Dialog>
  );
}

export function Sheet({ children, onClose, tabs }: { children: ReactNode; onClose: () => void; tabs?: ReactNode }) {
  useEscape(onClose);
  return createPortal(
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal>
        <div className="handle" />
        {tabs}
        <div className="sheet-body">{children}</div>
      </div>
    </>,
    document.body,
  );
}

// ---------- Controls ----------
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <span className="switch" onClick={(e) => e.stopPropagation()}>
      <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
      <span className="thumb" />
    </span>
  );
}

export function Tabs<T extends string | number>({
  tabs,
  value,
  onChange,
  fill,
}: {
  tabs: { value: T; label: ReactNode; count?: number }[];
  value: T;
  onChange: (v: T) => void;
  fill?: boolean;
}) {
  return (
    <nav className={`tabs${fill ? ' fill' : ''}`} role="tablist">
      {tabs.map((t) => (
        <button
          key={String(t.value)}
          role="tab"
          aria-selected={t.value === value}
          className={`tab${t.value === value ? ' active' : ''}`}
          onClick={() => onChange(t.value)}
        >
          {t.label}
          {t.count !== undefined && <span className="count">{t.count}</span>}
        </button>
      ))}
    </nav>
  );
}

/** Row with a tri-state checkbox (Tachiyomi filter style). */
export function TriRow({ label, value, onChange, disabled }: { label: string; value: TriState; onChange: (v: TriState) => void; disabled?: boolean }) {
  const icon = value === 1 ? 'check_box' : value === 2 ? 'disabled_by_default' : 'check_box_outline_blank';
  return (
    <div className={`row${disabled ? ' disabled' : ''}`} onClick={() => onChange(((value + 1) % 3) as TriState)} style={{ minHeight: 48 }}>
      <Icon name={icon} filled={value !== 0} className={`check-icon${value === 1 ? ' on' : value === 2 ? ' exclude' : ''}`} />
      <div className="body">{label}</div>
    </div>
  );
}

export function CheckRow({ label, checked, onChange, sub }: { label: string; checked: boolean; onChange: (v: boolean) => void; sub?: string }) {
  return (
    <div className="row" onClick={() => onChange(!checked)} style={{ minHeight: 48 }}>
      <Icon name={checked ? 'check_box' : 'check_box_outline_blank'} filled={checked} className={`check-icon${checked ? ' on' : ''}`} />
      <div className="body">
        <div>{label}</div>
        {sub && <div className="secondary-text">{sub}</div>}
      </div>
    </div>
  );
}

export function RadioRow({ label, checked, onClick }: { label: ReactNode; checked: boolean; onClick: () => void }) {
  return (
    <div className="row" onClick={onClick} style={{ minHeight: 48 }}>
      <Icon name={checked ? 'radio_button_checked' : 'radio_button_unchecked'} className={`check-icon${checked ? ' on' : ''}`} />
      <div className="body">{label}</div>
    </div>
  );
}

export function SortRow({ label, active, desc, onClick }: { label: string; active: boolean; desc: boolean; onClick: () => void }) {
  return (
    <div className="row" onClick={onClick} style={{ minHeight: 48 }}>
      <Icon name={active ? (desc ? 'arrow_downward' : 'arrow_upward') : 'swap_vert'} className={`check-icon${active ? ' on' : ''}`} style={active ? undefined : { opacity: 0 }} />
      <div className="body">{label}</div>
    </div>
  );
}

export function Empty({ message, face, children }: { message: string; face?: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="face">{face ?? randomFace(message)}</div>
      <div className="msg">{message}</div>
      {children}
    </div>
  );
}

export function Spinner({ small }: { small?: boolean }) {
  return <div className={`spinner${small ? ' small' : ''}`} role="progressbar" />;
}

export function SnackbarHost() {
  const list = toasts.use();
  return (
    <div className="snackbar-host" aria-live="polite">
      {list.map((t) => (
        <div className="snackbar" key={t.id}>
          <span style={{ flex: 1 }}>{t.message}</span>
          {t.action && (
            <button
              className="btn text small"
              onClick={() => {
                t.action!.run();
                toasts.set((l) => l.filter((x) => x.id !== t.id));
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/** Long press (touch) or right click to trigger selection, like the Android app. */
export function useLongPress(onLong: () => void, onClick: (e: React.MouseEvent) => void) {
  const timer = useRef<number>();
  const fired = useRef(false);
  const start = useRef<{ x: number; y: number }>();
  return {
    onPointerDown(e: React.PointerEvent) {
      if (e.button !== 0) return;
      fired.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      timer.current = window.setTimeout(() => {
        fired.current = true;
        navigator.vibrate?.(20);
        onLong();
      }, 500);
    },
    onPointerMove(e: React.PointerEvent) {
      if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) clearTimeout(timer.current);
    },
    onPointerUp() {
      clearTimeout(timer.current);
    },
    onPointerLeave() {
      clearTimeout(timer.current);
    },
    onClick(e: React.MouseEvent) {
      if (fired.current) {
        e.preventDefault();
        fired.current = false;
        return;
      }
      onClick(e);
    },
    onContextMenu(e: React.MouseEvent) {
      e.preventDefault();
      clearTimeout(timer.current);
      onLong();
    },
  };
}
