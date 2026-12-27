import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { CheckRow, ConfirmDialog, Dialog, Icon, RadioRow, Spinner, TopBar } from '../components/ui';
import { db } from '../db';
import { backupFileName, createBackup, downloadBlob, restoreBackup, type RestoreResult } from '../lib/backup';
import { formatBytes, formatDate, formatTime } from '../lib/format';
import { disablePush, enablePush, getServerUpdates, pushEnabledHere, pushSupported, runServerUpdate, setServerUpdates, testPush, type ServerUpdates } from '../lib/serverUpdates';
import { clearNonLibrary } from '../lib/library';
import { errorMessage, toast } from '../lib/store';
import { DEFAULT_SETTINGS, getSettings, replaceSettings, setSettings, useSettings, type Settings as S } from '../settings';
import { resetSyncState, startSync, syncNow, syncStore } from '../lib/sync';
import { accountStore } from '../lib/account';
import AccountSettings from './AccountSettings';
import { TrackingSettings } from '../components/Tracking';
import { runnerStore } from '../sources/runner';
import { COLOR_SCHEMES, schemeOf } from '../theme';
import { LanguagesDialog } from './Browse';
import { SwitchRow } from './Library';
import { BarDialog } from '../components/BarSettings';
import { knowsConnection, resumeDownloads } from '../lib/downloads';
import { chosenTabs, TABS } from '../lib/tabs';
import { ShortcutsDialog } from '../components/Shortcuts';

const SECTIONS = [
  { id: 'account', icon: 'account_circle', title: 'Account', sub: 'Picture, name, password, accounts' },
  { id: 'appearance', icon: 'palette', title: 'Appearance', sub: 'Theme, date & time format' },
  { id: 'library', icon: 'collections_bookmark', title: 'Library', sub: 'Categories, global update' },
  { id: 'reader', icon: 'chrome_reader_mode', title: 'Reader', sub: 'Reading mode, display, navigation' },
  { id: 'downloads', icon: 'download', title: 'Downloads', sub: 'Automatic download, download ahead' },
  { id: 'browse', icon: 'explore', title: 'Browse', sub: 'Sources, extensions, global search' },
  { id: 'tracking', icon: 'sync', title: 'Tracking', sub: 'AniList, MyAnimeList' },
  { id: 'data', icon: 'storage', title: 'Data and storage', sub: 'Manual & automatic backups, storage space' },
  { id: 'advanced', icon: 'code', title: 'Advanced', sub: 'Reset settings, clear data' },
  { id: 'about', icon: 'info', title: 'About', sub: 'Tachiyomi Web 1.0.0' },
];

export default function Settings() {
  const { section } = useParams();
  const nav = useNavigate();
  const sec = SECTIONS.find((s) => s.id === section);
  const { accounts, me } = accountStore.use();
  if (section === 'about') {
    nav('/more/about', { replace: true });
    return null;
  }
  return (
    <div className="no-nav-page">
      <TopBar back title={sec?.title ?? 'Settings'} />
      <div className="narrow" style={{ paddingBottom: 48 }}>
        {!sec &&
          SECTIONS.filter((s) => s.id !== 'account' || accounts).map((s) => (
            <div className="row" key={s.id} onClick={() => nav(`/more/settings/${s.id}`)}>
              <Icon name={s.icon} className="lead" style={{ color: 'var(--primary)' }} />
              <div className="body">
                <div className="primary-text">{s.title}</div>
                <div className="secondary-text">{s.id === 'account' && me ? `${me.displayName || me.name} · ${s.sub}` : s.sub}</div>
              </div>
            </div>
          ))}
        {sec?.id === 'account' && <AccountSettings />}
        {sec?.id === 'appearance' && <Appearance />}
        {sec?.id === 'library' && <LibrarySettings />}
        {sec?.id === 'reader' && <ReaderSettings />}
        {sec?.id === 'downloads' && <DownloadSettings />}
        {sec?.id === 'browse' && <BrowseSettings />}
        {sec?.id === 'tracking' && <TrackingSettings />}
        {sec?.id === 'data' && <DataSettings />}
        {sec?.id === 'advanced' && <Advanced />}
      </div>
    </div>
  );
}

function Header({ children }: { children: ReactNode }) {
  return <div className="list-header">{children}</div>;
}

/** List preference: shows the current value, opens a dialog with radio choices. */
function ListPref<T extends string | number>({ title, value, options, onChange }: { title: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="row" onClick={() => setOpen(true)}>
        <div className="body">
          <div className="primary-text">{title}</div>
          <div className="secondary-text">{options.find((o) => o[0] === value)?.[1]}</div>
        </div>
      </div>
      {open && (
        <Dialog title={title} small flush onClose={() => setOpen(false)} actions={<button className="btn text" onClick={() => setOpen(false)}>Cancel</button>}>
          {options.map(([v, l]) => (
            <RadioRow
              key={String(v)}
              label={l}
              checked={v === value}
              onClick={() => {
                onChange(v);
                setOpen(false);
              }}
            />
          ))}
        </Dialog>
      )}
    </>
  );
}

function Pref({ title, sub, onClick, icon }: { title: string; sub?: ReactNode; onClick?: () => void; icon?: string }) {
  return (
    <div className="row" onClick={onClick} style={onClick ? undefined : { cursor: 'default' }}>
      {icon && <Icon name={icon} className="lead" />}
      <div className="body">
        <div className="primary-text" style={{ whiteSpace: 'normal' }}>
          {title}
        </div>
        {sub && <div className="secondary-text wrap">{sub}</div>}
      </div>
    </div>
  );
}

function Appearance() {
  const st = useSettings();
  const [bar, setBar] = useState(false);
  const scheme = (id: string) => schemeOf(id, st.customColor);
  const dark = document.documentElement.dataset.theme !== 'light';
  return (
    <>
      <Header>Theme</Header>
      <div className="chip-row">
        {(
          [
            ['system', 'System', 'brightness_auto'],
            ['light', 'Light', 'light_mode'],
            ['dark', 'Dark', 'dark_mode'],
          ] as const
        ).map(([v, l, i]) => (
          <button key={v} className={`chip${st.themeMode === v ? ' selected' : ''}`} onClick={() => setSettings({ themeMode: v })}>
            <Icon name={i} /> {l}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 12, overflowX: 'auto', padding: '8px 16px 16px' }}>
        {[...Object.keys(COLOR_SCHEMES), 'custom'].map((id) => {
          const p = dark ? scheme(id).dark : scheme(id).light;
          const bg = dark && st.amoled ? '#000' : p[6];
          const selected = st.colorScheme === id;
          return (
            <button key={id} onClick={() => setSettings({ colorScheme: id })} style={{ flexShrink: 0, width: 96, textAlign: 'center' }} title={scheme(id).name}>
              <div
                style={{
                  height: 150,
                  borderRadius: 16,
                  background: bg,
                  border: `3px solid ${selected ? p[0] : 'var(--divider)'}`,
                  padding: 8,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  position: 'relative',
                }}
              >
                <div style={{ height: 14, borderRadius: 4, background: p[7], opacity: 0.85, width: '70%' }} />
                <div style={{ display: 'flex', gap: 4 }}>
                  <div style={{ height: 36, flex: 1, borderRadius: 4, background: p[8] }} />
                  <div style={{ height: 36, flex: 1, borderRadius: 4, background: p[0] }} />
                </div>
                <div style={{ height: 10, borderRadius: 4, background: p[5], width: '50%' }} />
                <div style={{ marginTop: 'auto', height: 22, borderRadius: 6, background: p[10], display: 'flex', alignItems: 'center', justifyContent: 'space-around' }}>
                  <span style={{ width: 16, height: 8, borderRadius: 4, background: p[3] }} />
                  <span style={{ width: 8, height: 8, borderRadius: 4, background: p[9], opacity: 0.6 }} />
                  <span style={{ width: 8, height: 8, borderRadius: 4, background: p[9], opacity: 0.6 }} />
                </div>
                {selected && (
                  <span className="material-symbols-rounded filled" style={{ position: 'absolute', top: 6, right: 6, color: p[0], fontSize: 20 }}>
                    check_circle
                  </span>
                )}
              </div>
              <div className="small-text" style={{ marginTop: 6 }}>
                {scheme(id).name}
              </div>
            </button>
          );
        })}
      </div>
      {st.colorScheme === 'custom' && (
        <label className="row" style={{ cursor: 'pointer' }}>
          <div className="body">
            <div className="primary-text">Your color</div>
            <div className="secondary-text wrap">The rest of the theme is made from it, so text stays readable whatever you pick</div>
          </div>
          <input type="color" className="color-pick" value={st.customColor} onChange={(e) => setSettings({ customColor: e.target.value })} />
        </label>
      )}
      <SwitchRow label="Pure black dark mode" value={st.amoled} onChange={(v) => setSettings({ amoled: v })} />
      <SwitchRow label="TV mode" sub="Everything bigger, and moved around with a remote's arrows, the arrow keys or a gamepad. Back is Esc or the gamepad's B" value={st.tvMode} onChange={(v) => setSettings({ tvMode: v })} />
      <SwitchRow label="Color series pages by their cover" value={st.coverColors} onChange={(v) => setSettings({ coverColors: v })} />
      <Header>Getting around</Header>
      <Pref title="Your bar" sub={chosenTabs(st.navTabs).map((t) => t.label).join(', ')} icon="bottom_navigation" onClick={() => setBar(true)} />
      {bar && <BarDialog onClose={() => setBar(false)} />}
      <ListPref title="Opens with" value={st.startPage} onChange={(v) => setSettings({ startPage: v })} options={TABS.map((t): [string, string] => [t.to, t.label])} />
      <Header>Timestamps</Header>
      <SwitchRow label="Relative timestamps" sub='"Yesterday" instead of the date' value={st.relativeTime} onChange={(v) => setSettings({ relativeTime: v })} />
      <ListPref
        title="Date format"
        value={st.dateFormat}
        onChange={(v) => setSettings({ dateFormat: v })}
        options={[
          ['locale', `Default (${new Date().toLocaleDateString()})`],
          ['iso', 'yyyy-MM-dd'],
          ['dmy', 'dd/MM/yyyy'],
          ['mdy', 'MM/dd/yyyy'],
        ]}
      />
    </>
  );
}

/** The server's own scheduled updates and this device's new-chapter notifications (server/updater.mjs). */
function ServerUpdatePrefs() {
  const [s, setS] = useState<ServerUpdates | null | undefined>();
  const [pushHere, setPushHere] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const v = await getServerUpdates();
      if (alive) setS(v);
      if (alive) setPushHere(await pushEnabledHere());
    };
    void load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  if (!s) return null;
  const change = (patch: Parameters<typeof setServerUpdates>[0]) => setServerUpdates(patch).then(setS, (e) => toast(errorMessage(e)));
  const last = s.lastResult;
  return (
    <>
      <SwitchRow
        label="Check for new chapters on the server"
        sub="Your server checks your library on its own, with no tab open, for the website and the app alike"
        value={s.enabled}
        onChange={(enabled) => change({ enabled })}
      />
      {s.enabled && (
        <>
          <ListPref
            title="Server checks"
            value={s.hours}
            onChange={(hours) => change({ hours })}
            options={[
              [6, 'Every 6 hours'],
              [12, 'Every 12 hours'],
              [24, 'Daily'],
              [48, 'Every 2 days'],
              [168, 'Weekly'],
            ]}
          />
          <Pref
            title={s.running ? 'Checking now…' : 'Check now'}
            sub={
              last
                ? `Last check ${formatDate(last.at)} ${formatTime(last.at)}: ${last.checked} series, ${last.newChapters} new chapter${last.newChapters === 1 ? '' : 's'}${last.failed ? `, ${last.failed} failed` : ''}`
                : 'Not checked yet'
            }
            onClick={() => !s.running && runServerUpdate().then(setS, (e) => toast(errorMessage(e)))}
          />
        </>
      )}
      {pushSupported() ? (
        <>
          <SwitchRow
            label="Notifications on this device"
            sub={
              s.pushCount
                ? `${s.pushCount} device${s.pushCount === 1 ? '' : 's'} signed up`
                : 'New chapters the server finds, and recommendations and messages from people on this server'
            }
            value={pushHere}
            onChange={async (on) => {
              if (busy) return;
              setBusy(true);
              try {
                if (on) await enablePush(s.pushKey);
                else await disablePush();
                setPushHere(await pushEnabledHere());
                setS(await getServerUpdates());
              } catch (e) {
                toast(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          />
          {pushHere && (
            <SwitchRow
              label="Recommendations, messages and watch parties"
              sub="From people on this server (Social), on every device signed up. Mute a single conversation in Social → Chat"
              value={s.social}
              onChange={(social) => change({ social })}
            />
          )}
          {s.quiet !== undefined && (
            <SwitchRow
              label="Quiet hours"
              sub="Nothing is sent to your devices in that time; one summary comes when it's over"
              value={!!s.quiet}
              onChange={(on) => change({ quiet: on ? { from: '22:00', to: '07:00', zone: Intl.DateTimeFormat().resolvedOptions().timeZone } : null })}
            />
          )}
          {s.quiet && (
            <div className="row" style={{ cursor: 'default', gap: 12, flexWrap: 'wrap' }}>
              {(['from', 'to'] as const).map((k) => (
                <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {k === 'from' ? 'From' : 'to'}
                  <input
                    type="time"
                    className="textfield"
                    style={{ width: 'auto' }}
                    value={s.quiet![k]}
                    onChange={(e) => e.target.value && change({ quiet: { ...s.quiet!, [k]: e.target.value, zone: Intl.DateTimeFormat().resolvedOptions().timeZone } })}
                  />
                </label>
              ))}
              <span className="muted small-text">{s.quiet.zone.replaceAll('_', ' ')} time</span>
            </div>
          )}
          {pushHere && <Pref title="Send a test notification" onClick={() => testPush().then((r) => toast(r.sent ? 'Sent' : 'No device got it'), (e) => toast(errorMessage(e)))} />}
        </>
      ) : (
        <Pref title="Notifications (new chapters, Social) need the site opened over https (or installed as an app on iPhone)." />
      )}
    </>
  );
}

function LibrarySettings() {
  const st = useSettings();
  const nav = useNavigate();
  const categories = useLiveQuery(() => db.categories.orderBy('order').toArray(), []) ?? [];
  const [catDialog, setCatDialog] = useState(false);
  return (
    <>
      <Header>Categories</Header>
      <Pref title="Edit categories" sub={`${categories.length} categories`} onClick={() => nav('/more/categories')} />
      <ListPref
        title="Default category"
        value={st.defaultCategory}
        onChange={(v) => setSettings({ defaultCategory: v })}
        options={[[-1, 'Always ask'], [0, 'Default'], ...categories.map((c) => [c.id!, c.name] as [number, string])]}
      />
      <Header>Global update</Header>
      <ServerUpdatePrefs />
      <ListPref
        title="Automatic updates in this browser"
        value={st.updateInterval}
        onChange={(v) => setSettings({ updateInterval: v })}
        options={[
          [0, 'Off'],
          [6, 'Every 6 hours'],
          [12, 'Every 12 hours'],
          [24, 'Daily'],
          [48, 'Every 2 days'],
          [168, 'Weekly'],
        ]}
      />
      <Pref title="Runs when you open Tachiyomi Web and the interval has passed (browsers can't update in the background). Skipped while your server checks for new chapters itself." />
      <Pref
        title="Categories"
        sub={
          st.updateCategories.length
            ? `Include: ${st.updateCategories.map((id) => (id === 0 ? 'Default' : categories.find((c) => c.id === id)?.name)).filter(Boolean).join(', ')}`
            : 'All'
        }
        onClick={() => setCatDialog(true)}
      />
      <ListPref
        title="Only update series read in the last"
        value={st.updateReadWithinMonths}
        onChange={(v) => {
          setSettings({ updateReadWithinMonths: v });
          setServerUpdates({ months: v }).catch(() => {});
        }}
        options={[
          [1, 'Month'],
          [3, '3 months'],
          [6, '6 months'],
          [12, 'Year'],
          [0, 'Any time (update all)'],
        ]}
      />
      <Pref title="Series you haven't read (or added) in that time aren't checked for new chapters, which keeps updates quick and light on the sources. Opening one still gets its new chapters." />
      <SwitchRow
        label="Check each series as often as it gets chapters"
        value={st.updateByRhythm}
        onChange={(v) => setSettings({ updateByRhythm: v })}
      />
      <Pref title="Automatic updates check a weekly series about every few days and a daily one twice a day; what you read in the last 3 days is always checked. Updating by hand checks everything." />
      <SwitchRow label='Skip entries with "Completed" status' value={st.updateSkipCompleted} onChange={(v) => setSettings({ updateSkipCompleted: v })} />
      <SwitchRow label="Skip entries with unread chapters" value={st.updateSkipUnread} onChange={(v) => setSettings({ updateSkipUnread: v })} />
      <SwitchRow label="Skip entries that haven't been started" value={st.updateSkipNotStarted} onChange={(v) => setSettings({ updateSkipNotStarted: v })} />
      {catDialog && (
        <Dialog title="Categories to update" small flush onClose={() => setCatDialog(false)} actions={<button className="btn text" onClick={() => setCatDialog(false)}>OK</button>}>
          <p style={{ padding: '0 24px', margin: 0 }} className="small-text">
            None selected = all
          </p>
          {[{ id: 0, name: 'Default' }, ...categories].map((c) => (
            <CheckRow
              key={c.id}
              label={c.name}
              checked={st.updateCategories.includes(c.id!)}
              onChange={(v) => setSettings({ updateCategories: v ? [...st.updateCategories, c.id!] : st.updateCategories.filter((x) => x !== c.id) })}
            />
          ))}
        </Dialog>
      )}
    </>
  );
}

function ReaderSettings() {
  const st = useSettings();
  const [keys, setKeys] = useState(false);
  const sw = (label: string, key: keyof S, sub?: string) => (
    <SwitchRow label={label} sub={sub} value={st[key] as boolean} onChange={(v) => setSettings({ [key]: v } as Partial<S>)} />
  );
  return (
    <>
      <Header>General</Header>
      <ListPref
        title="Default reading mode"
        value={st.readingMode}
        onChange={(v) => setSettings({ readingMode: v })}
        options={[
          ['ltr', 'Paged (left to right)'],
          ['rtl', 'Paged (right to left)'],
          ['vertical', 'Paged (vertical)'],
          ['webtoon', 'Webtoon'],
          ['continuous', 'Continuous vertical'],
        ]}
      />
      {sw('Long strip for manhwa and webtoons', 'autoStrip', 'Found by the tags, the source or the shape of the pages. A mode you choose for a series stays')}
      {sw('Show page number', 'showPageNumber')}
      {sw('Show the time left in the chapter', 'readerTimeLeft', 'Beside the page number, from how long your pages usually take')}
      {sw('Show the time and the battery', 'readerClock', "In the corner while you read. Some browsers don't tell the battery")}
      <ListPref
        title="Data saver: smaller pages"
        value={st.dataSaver}
        onChange={(v) => setSettings({ dataSaver: v })}
        options={[
          ['off', 'Off'],
          ['mobile', 'On mobile data (Chrome and Edge on Android)'],
          ['always', 'Always'],
        ]}
      />
      {sw('Keep screen on', 'keepScreenOn')}
      <ListPref
        title="Background color"
        value={st.readerBg}
        onChange={(v) => setSettings({ readerBg: v })}
        options={[
          ['black', 'Black'],
          ['gray', 'Gray'],
          ['white', 'White'],
          ['auto', 'Automatic'],
        ]}
      />
      <Header>Paged</Header>
      <ListPref
        title="Tap zones"
        value={st.tapLayout}
        onChange={(v) => setSettings({ tapLayout: v })}
        options={[
          ['default', 'Default (L shaped)'],
          ['kindle', 'Kindle-ish'],
          ['edge', 'Edge'],
          ['rightleft', 'Right and left'],
          ['disabled', 'Disabled'],
        ]}
      />
      {sw('Invert tap zones', 'invertTap')}
      <ListPref
        title="Scale type"
        value={st.scaleType}
        onChange={(v) => setSettings({ scaleType: v })}
        options={[
          ['fitScreen', 'Fit screen'],
          ['fitWidth', 'Fit width'],
          ['fitHeight', 'Fit height'],
          ['original', 'Original size'],
        ]}
      />
      {sw('Crop borders', 'cropBorders', 'Cuts plain white or black edges off the pages')}
      {sw('Double pages on wide screens', 'doublePages', 'Shows two pages side by side in landscape')}
      <Header>Webtoon</Header>
      <ListPref
        title="Side padding"
        value={st.webtoonPadding}
        onChange={(v) => setSettings({ webtoonPadding: v })}
        options={[0, 5, 10, 15, 20, 25].map((n) => [n, n ? `${n}%` : 'None'] as [number, string])}
      />
      {sw('Gap between pages', 'webtoonGap')}
      {sw('Automatically go to next chapter', 'autoNextChapter')}
      <Header>Navigation</Header>
      {sw('Skip chapters marked read', 'skipRead')}
      {sw('Skip duplicate chapters', 'skipDuplicates', 'When several scanlators have a chapter, go on to the next one')}
      <ListPref
        title="Preload pages"
        value={st.preloadPages}
        onChange={(v) => setSettings({ preloadPages: v })}
        options={[0, 2, 4, 6, 8, 10].map((n) => [n, String(n)] as [number, string])}
      />
      <Pref title="Your own shortcuts" sub="Choose the keys of the reader and the player" icon="keyboard" onClick={() => setKeys(true)} />
      {keys && <ShortcutsDialog onClose={() => setKeys(false)} />}
    </>
  );
}

function DownloadSettings() {
  const st = useSettings();
  const nav = useNavigate();
  const usage = useStorage();
  return (
    <>
      <Pref title="Storage" sub={usage ? `${formatBytes(usage.usage)} used of ${formatBytes(usage.quota)} available to this site` : 'Calculating…'} icon="storage" />
      <Pref title="What takes the space" sub="Downloaded chapters by series, to delete what you've read" onClick={() => nav('/more/storage')} icon="hard_drive" />
      <Header>While you read</Header>
      <ListPref
        title="Keep the next chapters on this device"
        value={st.keepAhead}
        onChange={(v) => setSettings({ keepAhead: v })}
        options={[[0, 'Off'], ...[1, 2, 3, 5, 10].map((n): [number, string] => [n, n === 1 ? 'The next one' : `The next ${n}`])]}
      />
      <SwitchRow
        label="Download only on Wi-Fi"
        sub={knowsConnection ? 'On mobile data the queue waits, and goes on by itself' : "This browser doesn't say which connection it uses, so it can't wait (Chrome on Android does)"}
        value={st.wifiOnly}
        onChange={(v) => {
          setSettings({ wifiOnly: v });
          resumeDownloads();
        }}
      />
      <Header>Delete chapters</Header>
      <SwitchRow label="After marked as read" value={st.removeAfterRead} onChange={(v) => setSettings({ removeAfterRead: v })} />
      <Header>Auto-download</Header>
      <SwitchRow label="Download new chapters" sub="After a library update" value={st.downloadNewChapters} onChange={(v) => setSettings({ downloadNewChapters: v })} />
      <ListPref
        title="Parallel page downloads"
        value={st.parallelPages}
        onChange={(v) => setSettings({ parallelPages: v })}
        options={[1, 2, 3, 4, 5, 6].map((n) => [n, String(n)] as [number, string])}
      />
    </>
  );
}

function BrowseSettings() {
  const st = useSettings();
  const nav = useNavigate();
  const [langs, setLangs] = useState(false);
  return (
    <>
      <Header>Sources</Header>
      <Pref title="Languages" sub={st.enabledLanguages.filter((l) => l !== 'all').join(', ') || 'None'} onClick={() => setLangs(true)} />
      <SwitchRow label="Hide entries already in library" value={st.hideInLibrary} onChange={(v) => setSettings({ hideInLibrary: v })} />
      <Header>Extensions</Header>
      <Pref title="Extension repos" sub={`${st.extensionRepos.length} repos`} onClick={() => nav('/browse/repos')} />
      <SwitchRow
        label="Show NSFW (18+) extensions"
        value={st.showNsfwExtensions}
        onChange={(v) => setSettings({ showNsfwExtensions: v })}
      />
      <Pref
        title="Unpin all sources"
        onClick={() => {
          setSettings({ pinnedSources: [] });
          toast('Unpinned all sources');
        }}
      />
      {langs && <LanguagesDialog onClose={() => setLangs(false)} />}
    </>
  );
}

function useStorage() {
  const [v, setV] = useState<{ usage: number; quota: number } | null>(null);
  useEffect(() => {
    navigator.storage?.estimate?.().then((e) => setV({ usage: e.usage ?? 0, quota: e.quota ?? 0 }));
  }, []);
  return v;
}

function DataSettings() {
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<RestoreResult | null>(null);
  const [clearDb, setClearDb] = useState(false);
  const usage = useStorage();
  const pages = useLiveQuery(() => db.pages.count(), []);

  const backup = async () => {
    setBusy('Creating backup…');
    try {
      downloadBlob(await createBackup(), backupFileName());
      toast('Backup created');
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const restore = async (f: File) => {
    setBusy('Restoring backup…');
    try {
      setResult(await restoreBackup(f, (d, t) => setBusy(`Restoring backup… ${d}/${t}`)));
    } catch (e) {
      toast(`Restore failed: ${errorMessage(e)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <SyncSettings />
      <Header>Backup and restore</Header>
      <div style={{ display: 'flex', gap: 8, padding: '8px 16px' }}>
        <button className="btn tonal" onClick={backup} disabled={!!busy}>
          <Icon name="backup" /> Create backup
        </button>
        <label className="btn tonal" style={{ cursor: 'pointer', opacity: busy ? 0.4 : 1 }}>
          <Icon name="restore" /> Restore backup
          <input hidden type="file" accept=".tachibk,.proto.gz,.gz,application/octet-stream" disabled={!!busy} onChange={(e) => e.target.files?.[0] && restore(e.target.files[0])} />
        </label>
      </div>
      <Pref
        title="Backups are Tachiyomi / Mihon compatible (.tachibk)"
        sub="Restore your Android library here, or take your web library back to the app. Entries open once their source's extension is installed; until then they show as 'Source not installed' but keep their read progress."
      />
      {busy && (
        <div className="row" style={{ cursor: 'default' }}>
          <Spinner small />
          <div className="body">{busy}</div>
        </div>
      )}
      <Header>Storage usage</Header>
      <Pref
        title={usage ? `${formatBytes(usage.usage)} used` : 'Calculating…'}
        sub={`${pages ?? 0} stored pages (downloads and local source). Quota: ${usage ? formatBytes(usage.quota) : '…'}`}
      />
      <Pref
        title="Clear database"
        sub="Delete history and chapters of entries that are not in your library"
        onClick={() => setClearDb(true)}
      />
      {clearDb && (
        <ConfirmDialog
          title="Clear database"
          message="Entries that are not in your library will be removed, along with their chapters and history."
          onClose={() => setClearDb(false)}
          onConfirm={async () => {
            const n = await clearNonLibrary();
            toast(`Removed ${n} entries`);
          }}
        />
      )}
      {result && (
        <Dialog title="Restore completed" small onClose={() => setResult(null)} actions={<button className="btn text" onClick={() => setResult(null)}>OK</button>}>
          <p>
            Restored {result.manga} entries with {result.chapters} chapters
            {result.categories ? ` and ${result.categories} new categories` : ''}.
          </p>
          {result.missingSources.length > 0 && (
            <p>
              Sources not available on the web (entries kept, can't be updated): <b>{result.missingSources.join(', ')}</b>
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}

function SyncSettings() {
  const st = useSettings();
  const sync = syncStore.use();
  useEffect(() => {
    // refresh the "x minutes ago" text
    const t = setInterval(() => syncStore.set((s) => ({ ...s })), 30_000);
    return () => clearInterval(t);
  }, []);
  const ago = (t: number) => {
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return new Date(t).toLocaleString();
  };
  const status =
    sync.status === 'off'
      ? 'Off: this device keeps its own library'
      : sync.status === 'unavailable'
        ? "This server doesn't support sync"
        : sync.status === 'syncing'
          ? 'Syncing…'
          : sync.status === 'error'
            ? `Last sync failed: ${sync.error}`
            : sync.lastSync
              ? `Synced ${ago(sync.lastSync)}${sync.pending ? ` · ${sync.pending} change${sync.pending === 1 ? '' : 's'} waiting` : ''}`
              : 'Not synced yet';
  return (
    <>
      <Header>Sync</Header>
      <SwitchRow
        label="Sync with this server"
        sub="Library, categories, reading progress, history, saved searches and feed are shared by every device signed in to your account. Downloads and settings stay on each device."
        value={st.syncEnabled}
        onChange={(v) => {
          setSettings({ syncEnabled: v });
          if (v) startSync();
          else syncStore.set((s) => ({ ...s, status: 'off' }));
        }}
      />
      {st.syncEnabled && <Pref title="Sync now" sub={status} icon="sync" onClick={() => syncNow()} />}
    </>
  );
}

function Advanced() {
  const [confirm, setConfirm] = useState<'settings' | 'all' | 'downloads' | null>(null);
  const runner = runnerStore.use();
  const runnerSummary =
    runner.available === null
      ? 'Checking…'
      : runner.available
        ? `Running on the server · ${runner.extensions.length} extension${runner.extensions.length === 1 ? '' : 's'} installed`
        : `Not available${runner.error ? `: ${runner.error}` : ''}`;
  return (
    <>
      <Header>Data</Header>
      <Pref title="Delete all downloaded chapters" onClick={() => setConfirm('downloads')} />
      <Pref title="Reset all settings" sub="Library, reader and appearance settings go back to defaults" onClick={() => setConfirm('settings')} />
      <Pref title="Delete all app data" sub="Library, history, downloads, local source and settings" onClick={() => setConfirm('all')} />
      <Header>Network</Header>
      <Pref title="Extension runner" sub={runnerSummary} />
      {confirm === 'downloads' && (
        <ConfirmDialog
          title="Delete downloads"
          message="All downloaded chapters will be deleted. Local source files are kept."
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            const ids = await db.downloads.toCollection().primaryKeys();
            await db.transaction('rw', db.downloads, db.pages, async () => {
              await db.pages.where('chapterId').anyOf(ids).delete();
              await db.downloads.clear();
            });
            toast('Downloads deleted');
          }}
        />
      )}
      {confirm === 'settings' && (
        <ConfirmDialog
          title="Reset settings"
          message="Are you sure?"
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            replaceSettings(DEFAULT_SETTINGS);
            toast('Settings reset');
          }}
        />
      )}
      {confirm === 'all' && (
        <ConfirmDialog
          title="Delete all app data"
          message={
            getSettings().syncEnabled
              ? "This deletes your library, history, downloads and settings from this browser only. The synced library on the server isn't touched and comes back the next time this device syncs."
              : "This deletes your whole library, history, downloads and settings from this browser. It can't be undone; create a backup first."
          }
          confirmLabel="Delete"
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            resetSyncState();
            await db.delete();
            localStorage.clear();
            location.href = '/';
          }}
        />
      )}
    </>
  );
}
