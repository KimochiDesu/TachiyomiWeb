// Settings → Appearance → Your bar: what it has, in which order, and the page the site opens with.
import { chosenTabs, TABS, USUAL_TABS } from '../lib/tabs';
import { setSettings, useSettings } from '../settings';
import { Dialog, Icon, IconButton, Switch } from './ui';

export function BarDialog({ onClose }: { onClose: () => void }) {
  const { navTabs } = useSettings();
  const on = chosenTabs(navTabs);
  const list = [...on, ...TABS.filter((t) => !on.includes(t))];
  const save = (tabs: typeof TABS) => setSettings({ navTabs: tabs.map((t) => t.to) });
  const move = (i: number, by: number) => {
    const next = [...on];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    save(next);
  };
  return (
    <Dialog
      title="Your bar"
      small
      flush
      onClose={onClose}
      actions={
        <>
          <button className="btn text" style={{ marginRight: 'auto' }} onClick={() => setSettings({ navTabs: USUAL_TABS })}>
            As it was
          </button>
          <button className="btn text" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      {list.map((t) => {
        const i = on.indexOf(t);
        return (
          <div key={t.to} className="row" style={{ cursor: 'default', paddingRight: 16 }}>
            <Icon name={t.icon} className="lead" />
            <div className="body">{t.label}</div>
            {i >= 0 && (
              <>
                <IconButton icon="arrow_upward" label={`${t.label} earlier`} disabled={i === 0} onClick={() => move(i, -1)} />
                <IconButton icon="arrow_downward" label={`${t.label} later`} disabled={i === on.length - 1} onClick={() => move(i, 1)} />
              </>
            )}
            {t.to !== '/more' && <Switch checked={i >= 0} label={t.label} onChange={(v) => save(v ? [...on, t] : on.filter((x) => x !== t))} />}
          </div>
        );
      })}
    </Dialog>
  );
}
