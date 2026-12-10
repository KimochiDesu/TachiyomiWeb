import { useState } from 'react';
import type { Filter, FilterValues } from '../sources/types';
import { CheckRow, Icon, RadioRow, Sheet, SortRow, TriRow } from './ui';

export function defaultFilterValues(filters: Filter[]): FilterValues {
  const v: FilterValues = {};
  for (const f of filters) {
    if (f.type === 'select' && f.default) v[f.key] = f.default;
    if (f.type === 'sort' && f.default) v[f.key] = { ...f.default };
    if (f.type === 'check' && f.default) v[f.key] = [...f.default];
    if (f.type === 'tristate' && f.default) v[f.key] = { ...f.default };
    if (f.type === 'text' && f.default) v[f.key] = f.default;
  }
  return v;
}

function Group({ title, children, initiallyOpen }: { title: string; children: React.ReactNode; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(!!initiallyOpen);
  return (
    <div>
      <div className="row" onClick={() => setOpen(!open)} style={{ minHeight: 48 }}>
        <div className="body" style={{ fontWeight: 500 }}>
          {title}
        </div>
        <Icon name={open ? 'expand_less' : 'expand_more'} />
      </div>
      {open && <div style={{ paddingLeft: 8 }}>{children}</div>}
    </div>
  );
}

export function FilterSheet({
  filters,
  values,
  onApply,
  onClose,
  onSave,
  savedSearches,
  onLoadSaved,
  onDeleteSaved,
}: {
  filters: Filter[];
  values: FilterValues;
  onApply: (v: FilterValues) => void;
  onClose: () => void;
  onSave?: (name: string, v: FilterValues) => void;
  savedSearches?: { id?: number; name: string }[];
  onLoadSaved?: (id: number) => void;
  onDeleteSaved?: (id: number) => void;
}) {
  const [v, setV] = useState<FilterValues>(() => structuredClone(values));
  const [saving, setSaving] = useState<string | null>(null);
  const set = (k: string, val: unknown) => setV((p) => ({ ...p, [k]: val }));

  return (
    <Sheet onClose={onClose}>
      <div style={{ display: 'flex', gap: 8, padding: '4px 16px 8px', alignItems: 'center', position: 'sticky', top: 0, background: 'var(--surface-container)', zIndex: 2 }}>
        <button className="btn text" onClick={() => setV(defaultFilterValues(filters))}>
          Reset
        </button>
        {onSave && (
          <button className="icon-btn" title="Save search" onClick={() => setSaving('')}>
            <Icon name="bookmark_add" />
          </button>
        )}
        <div style={{ flex: 1 }} />
        <button
          className="btn filled"
          onClick={() => {
            onApply(v);
            onClose();
          }}
        >
          Filter
        </button>
      </div>
      {saving !== null && (
        <div style={{ display: 'flex', gap: 8, padding: '0 16px 12px' }}>
          <input className="textfield" placeholder="Saved search name" autoFocus value={saving} onChange={(e) => setSaving(e.target.value)} />
          <button
            className="btn tonal"
            disabled={!saving.trim()}
            onClick={() => {
              onSave!(saving.trim(), v);
              setSaving(null);
            }}
          >
            Save
          </button>
        </div>
      )}
      {!!savedSearches?.length && (
        <div className="chip-row" style={{ flexWrap: 'wrap' }}>
          {savedSearches.map((s) => (
            <span key={s.id} className="chip" onClick={() => (onLoadSaved?.(s.id!), onClose())} style={{ cursor: 'pointer' }}>
              <Icon name="bookmark" />
              {s.name}
              <span
                className="material-symbols-rounded"
                style={{ fontSize: 16, marginLeft: 2 }}
                title="Delete saved search"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteSaved?.(s.id!);
                }}
              >
                close
              </span>
            </span>
          ))}
        </div>
      )}
      {filters.map((f) => {
        switch (f.type) {
          case 'header':
            return (
              <div key={f.key} className="list-header">
                {f.name}
              </div>
            );
          case 'text':
            return (
              <div key={f.key} className="section" style={{ marginBottom: 8 }}>
                <label className="field-label">{f.name}</label>
                <input className="textfield" value={v[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} />
              </div>
            );
          case 'select':
            return (
              <Group key={f.key} title={f.name}>
                {f.options.map((o) => (
                  <RadioRow key={o.value} label={o.label} checked={(v[f.key] ?? f.default) === o.value} onClick={() => set(f.key, o.value)} />
                ))}
              </Group>
            );
          case 'sort': {
            const cur = v[f.key] ?? f.default;
            return (
              <Group key={f.key} title={f.name} initiallyOpen>
                {f.options.map((o) => (
                  <SortRow
                    key={o.value}
                    label={o.label}
                    active={cur?.value === o.value}
                    desc={!!cur?.desc}
                    onClick={() => set(f.key, { value: o.value, desc: cur?.value === o.value ? !cur.desc : true })}
                  />
                ))}
              </Group>
            );
          }
          case 'check': {
            const cur: string[] = v[f.key] ?? f.default ?? [];
            return (
              <Group key={f.key} title={f.name}>
                {f.options.map((o) => (
                  <CheckRow
                    key={o.value}
                    label={o.label}
                    checked={cur.includes(o.value)}
                    onChange={(on) => set(f.key, on ? [...cur, o.value] : cur.filter((x) => x !== o.value))}
                  />
                ))}
              </Group>
            );
          }
          case 'tristate': {
            const cur: Record<string, 1 | 2> = v[f.key] ?? {};
            let lastGroup = '';
            return (
              <Group key={f.key} title={f.name}>
                {f.options.map((o) => {
                  const g = f.groups?.[o.value] ?? '';
                  const header = g !== lastGroup ? g : '';
                  lastGroup = g;
                  return (
                    <div key={o.value}>
                      {header && <div className="list-header muted">{header}</div>}
                      <TriRow
                        label={o.label}
                        value={cur[o.value] ?? 0}
                        onChange={(t) => {
                          const n = { ...cur };
                          if (t === 0) delete n[o.value];
                          else n[o.value] = t;
                          set(f.key, n);
                        }}
                      />
                    </div>
                  );
                })}
              </Group>
            );
          }
        }
      })}
    </Sheet>
  );
}
