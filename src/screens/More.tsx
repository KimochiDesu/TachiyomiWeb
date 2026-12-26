import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { quickSearch } from '../components/QuickSearch';
import { Icon, Switch } from '../components/ui';
import { db } from '../db';
import { setSettings, useSettings } from '../settings';
import { accountStore } from '../lib/account';
import { newsStore } from '../lib/tour';
import { useVersionInfo } from '../lib/version';
import { Avatar } from './AccountSettings';
import { nsfwStore } from '../lib/nsfw';

/** [onHold]: More's way into the NSFW view and out of it, which nothing on the screen gives away. */
export function LogoHeader({ onHold }: { onHold?: () => void }) {
  const timer = useRef(0);
  const stop = () => clearTimeout(timer.current);
  const press = () => {
    stop();
    timer.current = window.setTimeout(() => onHold?.(), 700);
  };
  useEffect(() => stop, []);
  const hold = onHold && { onPointerDown: press, onPointerUp: stop, onPointerLeave: stop, onPointerCancel: stop, onContextMenu: (e: React.MouseEvent) => e.preventDefault(), draggable: false, style: { WebkitTouchCallout: 'none', userSelect: 'none' } as React.CSSProperties };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '32px 0 16px', gap: 12 }}>
      <img src="/icon.svg" alt="" width={72} height={72} {...hold} />
      <div style={{ fontSize: 20, fontWeight: 500 }}>Tachiyomi Web</div>
    </div>
  );
}

export default function More() {
  const nav = useNavigate();
  const st = useSettings();
  const { me, admin } = accountStore.use();
  const [version] = useVersionInfo();
  const news = newsStore.use();
  const queued = useLiveQuery(() => db.downloads.where('status').anyOf('queued', 'downloading', 'error').count(), []) ?? 0;
  const item = (icon: string, label: string, to: string, sub?: string) => (
    <div className="row" onClick={() => nav(to)}>
      <Icon name={icon} className="lead" style={{ color: 'var(--primary)' }} />
      <div className="body">
        <div className="primary-text">{label}</div>
        {sub && <div className="secondary-text">{sub}</div>}
      </div>
    </div>
  );
  return (
    <div className="narrow">
      <LogoHeader onHold={() => nsfwStore.set((s) => ({ ...s, on: !s.on }))} />
      {me && (
        <div className="row" onClick={() => nav('/more/settings/account')}>
          <Avatar user={me} size={40} />
          <div className="body">
            <div className="primary-text">{me.displayName || me.name}</div>
            <div className="secondary-text">
              @{me.name}
              {me.admin && ' · admin'} · Account
            </div>
          </div>
          <Icon name="chevron_right" className="muted" />
        </div>
      )}
      {version?.admin && version.newer && version.url && (
        <a className="row" href={version.url} target="_blank" rel="noopener">
          <Icon name="new_releases" className="lead" style={{ color: 'var(--primary)' }} />
          <div className="body">
            <div className="primary-text">Update available</div>
            <div className="secondary-text wrap">
              Tachiyomi Web {version.latest} is out (this server has {version.version}). Tap to see what's new.
            </div>
          </div>
          <Icon name="open_in_new" className="muted" />
        </a>
      )}
      <div className="divider" />
      <div className="row" onClick={() => quickSearch.set(true)}>
        <Icon name="search" className="lead" style={{ color: 'var(--primary)' }} />
        <div className="body">
          <div className="primary-text">Search everything</div>
          <div className="secondary-text wrap">Your library, chats, screens and settings (Ctrl + K)</div>
        </div>
      </div>
      <div className="row" onClick={() => setSettings({ downloadedOnly: !st.downloadedOnly })}>
        <Icon name="cloud_off" className="lead" style={{ color: 'var(--primary)' }} />
        <div className="body">
          <div className="primary-text">Downloaded only</div>
          <div className="secondary-text wrap">Filters all entries in your library</div>
        </div>
        <Switch label="Downloaded only" checked={st.downloadedOnly} onChange={(v) => setSettings({ downloadedOnly: v })} />
      </div>
      <div className="row" onClick={() => setSettings({ incognito: !st.incognito })}>
        <Icon name="visibility_off" className="lead" style={{ color: 'var(--primary)' }} />
        <div className="body">
          <div className="primary-text">Incognito mode</div>
          <div className="secondary-text wrap">Pauses reading history</div>
        </div>
        <Switch label="Incognito mode" checked={st.incognito} onChange={(v) => setSettings({ incognito: v })} />
      </div>
      <div className="divider" />
      {item('tour', news ? "What's new · New" : "What's new", '/more/new', 'A list, and a short tour if you want one')}
      {item('wb_sunny', 'Today', '/more/today', 'Where you stopped, what’s new and what comes out')}
      {item('low_priority', 'Up next', '/more/next', 'What you want to read and watch next, in your order')}
      {item('download', 'Download queue', '/more/downloads', queued ? `${queued} remaining` : undefined)}
      {item('label', 'Categories', '/more/categories')}
      {item('photo_library', 'Page bookmarks', '/more/pages')}
      {item('query_stats', 'Statistics', '/more/stats')}
      {item('hourglass_bottom', 'What can I finish?', '/more/finish', 'What fits in the time you have, series you left behind, or one picked for you')}
      {item('luggage', 'Ready for a trip', '/more/trip', 'Enough chapters for a journey without a connection')}
      {item('auto_stories', 'Journal', '/more/journal', 'What you began and finished, month by month')}
      {item('fact_check', 'Library check-up', '/more/checkup', 'Missing chapters, and series that went quiet')}
      {item('compare_arrows', 'Compare two series', '/more/compare')}
      {me && item('favorite', 'Authors you follow', '/more/authors', 'What’s new from them')}
      {me && item('settings_remote', 'Remote', '/more/remote', 'Play and pause what’s on your computer or TV from here')}
      {me && item('next_plan', 'Sequels and anime', '/more/sequels', 'What follows what you finished, and the anime of your manga')}
      {item('settings_backup_restore', 'Data and storage', '/more/settings/data')}
      {me && admin && item('admin_panel_settings', 'Admin', '/more/admin', 'Server, accounts, invite links, extension updates')}
      <div className="divider" />
      {item('settings', 'Settings', '/more/settings')}
      {item('info', 'About', '/more/about')}
      {item('bug_report', 'Report a problem', '/more/report', 'Tell the people who run this server')}
      <div className="row" onClick={() => window.open('https://mihon.app/docs/guides/getting-started', '_blank', 'noopener')}>
        <Icon name="help" className="lead" style={{ color: 'var(--primary)' }} />
        <div className="body">
          <div className="primary-text">Help</div>
        </div>
      </div>
    </div>
  );
}
