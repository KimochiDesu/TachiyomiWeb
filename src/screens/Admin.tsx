// Admin page: the whole server at a glance (accounts, the extension runner, sources that fail, storage, backups),
// extension updates and invite links. Server side: server/admin.mjs.
import { AnnouncementEditor } from '../components/Announcement';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ConfirmDialog, Dialog, Icon, IconButton, Spinner, Switch, TopBar } from '../components/ui';
import { accountStore, viewAs } from '../lib/account';
import { adminApi, inviteLink, MAIN_GROUP, type AdminUser, type InstalledExtension, type Invite, type Overview, type PeopleGroup, type Problem, type SeenError, type SourceChecks } from '../lib/admin';
import { deleteServerVideo, serverVideos, uploadServerVideo, type ServerVideos } from '../lib/videos';
import { formatBytes, formatDate, formatTime } from '../lib/format';
import { errorMessage, toast } from '../lib/store';
import { Avatar } from './AccountSettings';
import { PersonNote } from '../components/PersonNote';
import { onlineText, useSocial } from '../lib/social';

const HOURS = [3, 6, 12, 24, 48];
const USES = [1, 2, 3, 5, 10, 25];
const DAYS = [1, 3, 7, 14, 30];

function Card({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section style={{ margin: '8px 16px 16px' }}>
      <div className="list-header" style={{ padding: '8px 0', display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ flex: 1 }}>{title}</span>
        {action}
      </div>
      <div style={{ background: 'var(--surface-container)', borderRadius: 16, padding: '8px 0', overflow: 'hidden' }}>{children}</div>
    </section>
  );
}

/** The server's own videos (the source "Local"): what's there, adding and removing. */
function VideosCard() {
  const nav = useNavigate();
  const [videos, setVideos] = useState<ServerVideos>();
  const [show, setShow] = useState('');
  const [sending, setSending] = useState('');
  const [removing, setRemoving] = useState<string>();
  useEffect(() => {
    serverVideos().then(setVideos, () => {});
  }, []);
  // opened from Local's "Add videos"
  const top = useRef<HTMLDivElement>(null);
  const there = !!videos;
  useEffect(() => {
    if (there && location.hash === '#videos') top.current?.scrollIntoView({ block: 'center' });
  }, [there]);
  // closing the page would stop it
  useEffect(() => {
    if (!sending) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', stay);
    return () => window.removeEventListener('beforeunload', stay);
  }, [sending]);
  const upload = async (files: File[]) => {
    let done = 0;
    for (const [i, f] of files.entries()) {
      try {
        await uploadServerVideo(f, show, (at) => setSending(`${f.name}: ${Math.floor((at / f.size) * 100)}%${files.length > 1 ? ` (${i + 1} of ${files.length})` : ''}`));
        done++;
      } catch (e) {
        toast(`${f.name}: ${errorMessage(e)}`, undefined, 8000);
      }
    }
    setSending('');
    if (done) toast(done === 1 ? 'Uploaded: it is in Local now' : `Uploaded ${done} files: they are in Local now`);
    serverVideos().then(setVideos, () => {});
  };
  if (!videos) return null;
  return (
    <div ref={top}>
    <Card title="Videos on the server" action={!!videos.files.length && <button className="btn small tonal" onClick={() => nav('/anime/source/80970')}>Open Local</button>}>
      <Row
        icon="upload_file"
        title="Add videos"
        sub={sending || `They show in the source "Local" for everyone, on the website and in the app. Subtitles and a picture with the video's name go with it. ${videos.free === null ? '' : `${formatBytes(videos.free)} free.`}`}
        trailing={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <input className="textfield" style={{ width: 170 }} placeholder="Show (empty: a film)" aria-label="Name of the show these are episodes of; empty for a film" maxLength={120} value={show} disabled={!!sending} onChange={(e) => setShow(e.target.value)} />
            <label className={`btn small tonal${sending ? ' disabled' : ''}`} style={{ cursor: 'pointer' }}>
              {sending ? <Spinner small /> : <Icon name="add" />} Choose files
              <input
                type="file"
                multiple
                disabled={!!sending}
                className="visually-hidden"
                accept="video/*,.mkv,.avi,.ts,.srt,.ass,.ssa,.vtt,.sub,.smi,.ttml,.jpg,.jpeg,.png,.webp"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  if (files.length) void upload(files);
                }}
              />
            </label>
          </div>
        }
      />
      {videos.files.map((f) => (
        <Row key={f.path} icon="movie" title={f.path} sub={formatBytes(f.size)} trailing={<IconButton icon="delete" label={`Delete ${f.path}`} onClick={() => setRemoving(f.path)} />} />
      ))}
      {removing && (
        <ConfirmDialog
          title="Delete this file?"
          message={`${removing} is deleted from the server for good.`}
          confirmLabel="Delete"
          onConfirm={() => deleteServerVideo(removing).then(setVideos, (e) => toast(errorMessage(e)))}
          onClose={() => setRemoving(undefined)}
        />
      )}
    </Card>
    </div>
  );
}

function Stats({ children }: { children: ReactNode }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8, padding: '8px 16px' }}>{children}</div>;
}

function Stat({ icon, value, label, warn }: { icon: string; value: ReactNode; label: string; warn?: boolean }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, padding: 8, textAlign: 'center' }}>
      <Icon name={icon} style={{ color: warn ? 'var(--error)' : 'var(--primary)' }} />
      <div style={{ fontSize: 18, fontWeight: 500 }}>{value}</div>
      <div className="muted small-text">{label}</div>
    </div>
  );
}

function Row({ icon, lead, title, sub, trailing, onClick }: { icon?: string; lead?: ReactNode; title: ReactNode; sub?: ReactNode; trailing?: ReactNode; onClick?: () => void }) {
  return (
    <div className="row" onClick={onClick} style={onClick ? undefined : { cursor: 'default' }}>
      {lead ?? (icon && <Icon name={icon} className="lead" style={{ color: 'var(--primary)' }} />)}
      <div className="body">
        <div className="primary-text" style={{ whiteSpace: 'normal' }}>
          {title}
        </div>
        {sub && <div className="secondary-text wrap">{sub}</div>}
      </div>
      {trailing}
    </div>
  );
}

function Chips<T extends number>({ values, value, label, onChange }: { values: T[]; value: T; label: (v: T) => string; onChange: (v: T) => void }) {
  return (
    <div className="chips" style={{ padding: '4px 16px 12px' }}>
      {values.map((v) => (
        <button key={v} className={`chip${v === value ? ' selected' : ''}`} onClick={() => onChange(v)}>
          {label(v)}
        </button>
      ))}
    </div>
  );
}

const when = (t: number) => (t ? `${formatDate(t)} ${formatTime(t)}` : 'never');
function ago(t: number) {
  if (!t) return 'not since the server started';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return formatDate(t);
}
function uptime(t: number) {
  const m = Math.floor((Date.now() - t) / 60000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
}
const RUNNER_STATUS: Record<string, string> = { running: 'Running', starting: 'Starting', failed: 'Stopped', missing: 'Not built', disabled: 'Turned off', stopped: 'Stopped' };

export default function Admin() {
  const nav = useNavigate();
  const { admin, loaded } = accountStore.use();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [errors, setErrors] = useState<{ items: SeenError[]; server: string[] }>({ items: [], server: [] });
  const [newInvite, setNewInvite] = useState(false);
  const [group, setGroup] = useState<PeopleGroup | 'new' | null>(null);
  const [dropGroup, setDropGroup] = useState<PeopleGroup | null>(null);
  const [busy, setBusy] = useState('');
  const social = useSocial();
  const [noteFor, setNoteFor] = useState<{ id: string; name: string } | null>(null);

  const load = useCallback(() => {
    adminApi.overview().then(
      (d) => (setData(d), setError('')),
      (e) => setError(errorMessage(e)),
    );
    adminApi.problems().then((r) => setProblems(r.problems), () => {});
    adminApi.errors().then(setErrors, () => {});
    adminApi.invites().then((r) => setInvites(r.invites), () => {});
  }, []);
  useEffect(() => {
    if (admin) load();
  }, [admin, load]);
  // while extensions are being checked, look again until it's done
  useEffect(() => {
    if (!data?.extensionUpdates.running && !data?.sourceChecks?.running) return;
    const t = setTimeout(load, 4000);
    return () => clearTimeout(t);
  }, [data, load]);

  if (loaded && !admin) return <p className="section muted">Only admins see this page.</p>;

  const ext = data?.extensionUpdates;
  const checks: SourceChecks = data?.sourceChecks ?? { enabled: false, off: true, running: false, lastRun: 0, sources: [] };
  const setChecks = (c: SourceChecks) => setData((d) => d && { ...d, sourceChecks: c });
  const setExt = (patch: { enabled?: boolean; hours?: number }) =>
    adminApi.setExtensionUpdates(patch).then(
      (s) => setData((d) => d && { ...d, extensionUpdates: s }),
      (e) => toast(errorMessage(e)),
    );
  const groupName = (id: string) => data?.groups.find((g) => g.id === id)?.name ?? 'a deleted group';
  const copy = (i: Invite) =>
    navigator.clipboard.writeText(inviteLink(i)).then(
      () => toast('Invite link copied'),
      () => toast(inviteLink(i), undefined, 10000),
    );
  const share = (i: Invite) => {
    const url = inviteLink(i);
    if (navigator.share) navigator.share({ title: 'Join me on Tachiyomi Web', url }).catch(() => {});
    else copy(i);
  };

  return (
    <div className="no-nav-page">
      <TopBar back title="Admin" actions={<IconButton icon="refresh" label="Refresh" onClick={load} />} />
      {error && <p className="section" style={{ color: 'var(--error)' }}>{error}</p>}
      {!data ? (
        !error && <Spinner />
      ) : (
        <div className="narrow">
          <Card title="Server">
            <Stats>
              <Stat icon="group" value={`${data.online} / ${data.users.length}`} label="Online / accounts" />
              <Stat icon="extension" value={data.extensions?.count ?? '–'} label={data.extensions ? `Extensions (${data.extensions.anime} anime)` : 'Extensions'} />
              <Stat icon="schedule" value={uptime(data.server.startedAt)} label={`Up · version ${data.server.version}`} />
              <Stat icon="memory" value={formatBytes(data.server.memory)} label="Server memory" />
              <Stat
                icon="terminal"
                warn={data.runner.status !== 'running'}
                value={RUNNER_STATUS[data.runner.status] ?? data.runner.status}
                label={data.runner.memory ? `Runner · ${formatBytes(data.runner.memory)} of ${data.runner.memoryLimit}` : 'Extension runner'}
              />
              <Stat icon="hard_drive" value={formatBytes(data.storage.reduce((n, s) => n + s.size, 0))} label="Data on disk" />
            </Stats>
            {data.runner.error && <Row icon="error" title="The extension runner isn't running" sub={data.runner.error} />}
            {data.runner.restarts > 0 && <Row icon="restart_alt" title={`The runner restarted ${data.runner.restarts} time${data.runner.restarts === 1 ? '' : 's'}`} sub={`Running since ${when(data.runner.startedAt)}`} />}
          </Card>

          {problems.length > 0 && (
            <Card title={`Problem reports (${problems.length})`}>
              {problems.map((p) => (
                <Row
                  key={p.id}
                  icon="bug_report"
                  title={p.text}
                  sub={`${p.name} · ${p.app} · ${when(p.at)}`}
                  trailing={
                    <>
                      <a className="icon-btn" href={`/__admin/problems/${p.id}`} download title="Download the report" aria-label="Download the report">
                        <Icon name="download" />
                      </a>
                      <IconButton
                        icon="delete"
                        label="Delete the report"
                        onClick={() => {
                          if (confirm('Delete this report?')) adminApi.deleteProblem(p.id).then((r) => setProblems(r.problems), (e) => toast(errorMessage(e)));
                        }}
                      />
                    </>
                  }
                />
              ))}
            </Card>
          )}

          <Card
            title="Errors people ran into"
            action={
              errors.items.length > 0 && (
                <button className="btn small text" onClick={() => adminApi.clearErrors().then(() => setErrors((x) => ({ ...x, items: [] })), (e) => toast(errorMessage(e)))}>
                  Clear
                </button>
              )
            }
          >
            {!errors.items.length && <p className="muted small-text" style={{ padding: '0 16px' }}>None since you last cleared this. They come by themselves; nobody has to report anything.</p>}
            {errors.items.slice(0, 20).map((x) => (
              <details key={x.text + x.version} className="seen-error">
                <summary>
                  <Icon name="error" />
                  <span>
                    <b>{x.text.split('\n')[0]}</b>
                    <span className="small-text">
                      {x.count} time{x.count === 1 ? '' : 's'}, {x.who.slice(0, 3).join(', ')}{x.who.length > 3 && ` and ${x.who.length - 3} more`} · {x.page} · version {x.version} · {ago(x.last)}
                    </span>
                  </span>
                </summary>
                <pre>{x.text}</pre>
              </details>
            ))}
            {errors.server.length > 0 && (
              <details className="seen-error">
                <summary>
                  <Icon name="dns" />
                  <span>
                    <b>The server's own log</b>
                    <span className="small-text">The last {errors.server.length} warnings and errors</span>
                  </span>
                </summary>
                <pre>{errors.server.join('\n')}</pre>
              </details>
            )}
          </Card>

          <Card title="Announcement">
            <AnnouncementEditor />
          </Card>

          <Card title="Accounts" action={<button className="btn small text" onClick={() => nav('/more/settings/account')}>Manage</button>}>
            {data.users.map((u) => (
              <Row
                key={u.id}
                lead={<Avatar user={u} size={36} />}
                onClick={social.available && u.id !== social.me ? () => setNoteFor({ id: u.id, name: u.displayName || u.name }) : undefined}
                title={
                  <>
                    {u.displayName || u.name}
                    {u.admin ? <span className="muted"> · admin</span> : data.groups.length > 1 && <span className="muted"> · {groupName(u.group)}</span>}
                  </>
                }
                sub={
                  <>
                    {u.online ? <span style={{ color: 'var(--primary)' }}>{onlineText(u)}</span> : `Last seen ${ago(u.lastSeen)}`}
                    {' · '}
                    {u.updates.enabled
                      ? u.updates.lastRun
                        ? `library checked ${ago(u.updates.lastRun)}${u.updates.lastResult?.failed ? `, ${u.updates.lastResult.failed} failed` : ''}`
                        : 'library not checked yet'
                      : 'library updates off'}
                    {u.updates.devices ? ` · ${u.updates.devices} device${u.updates.devices === 1 ? '' : 's'} with notifications` : ''}
                    {social.notes[u.id] && (
                      <span className="person-note-preview">
                        <Icon name="sticky_note_2" /> {social.notes[u.id]}
                      </span>
                    )}
                  </>
                }
                trailing={!u.admin && <IconButton icon="visibility" label={`View as ${u.displayName || u.name}`} onClick={() => viewAs(u.id)} />}
              />
            ))}
            {data.users.some((u) => !u.admin) && (
              <p className="small-text muted section">
                The eye shows you the site with that person's rights: no admin pages, and only the people and extensions their group has. The library and chats stay your own.
              </p>
            )}
          </Card>

          <Card title="Groups of people" action={<button className="btn small tonal" onClick={() => setGroup('new')}><Icon name="group_add" /> New group</button>}>
            {data.groups.map((g) => {
              const names = data.users.filter((u) => !u.admin && u.group === g.id).map((u) => u.displayName || u.name);
              return (
                <Row
                  key={g.id}
                  icon="groups"
                  title={g.name}
                  sub={`${names.length} ${names.length === 1 ? 'person' : 'people'}${names.length ? `: ${names.join(', ')}` : ''}${g.id === MAIN_GROUP ? '. New accounts start here.' : ''}${g.hidden.length ? `${g.id === MAIN_GROUP ? '' : '.'} ${g.hidden.length} extension${g.hidden.length === 1 ? '' : 's'} hidden from them.` : ''}`}
                  trailing={
                    <div style={{ display: 'flex' }}>
                      <IconButton icon="edit" label={`Edit ${g.name}: its name, ${g.id === MAIN_GROUP ? '' : 'people '}and extensions`} onClick={() => setGroup(g)} />
                      {g.id !== MAIN_GROUP && <IconButton icon="delete" label={`Delete ${g.name}`} onClick={() => setDropGroup(g)} />}
                    </div>
                  }
                />
              );
            })}
            <Row icon="visibility" title="Who sees whom" sub="People see only those in their own group, and the admins: in Social, chat, comments and scores. Each group has its own Everyone chat. Admins see everyone." />
          </Card>

          <Card title="Invite links" action={<button className="btn small tonal" onClick={() => setNewInvite(true)}><Icon name="add_link" /> New link</button>}>
            {invites === null && <Spinner small />}
            {invites?.length === 0 && <Row icon="link" title="No invite links" sub="An invite link lets someone make their own account: they pick the name and password. Nobody has to tell you a password." />}
            {invites?.map((i) => (
              <Row
                key={i.id}
                icon={i.open ? 'link' : 'link_off'}
                title={
                  <>
                    {i.note || 'Invite link'}
                    <span className="muted"> · {i.used.length} of {i.uses} used{i.group !== MAIN_GROUP && ` · for ${groupName(i.group)}`}</span>
                  </>
                }
                sub={
                  i.open
                    ? `Works until ${when(i.expires)}${i.used.length ? ` · joined: ${i.used.join(', ')}` : ''}`
                    : i.revoked
                      ? `Taken back${i.used.length ? ` · joined: ${i.used.join(', ')}` : ''}`
                      : i.used.length >= i.uses
                        ? `Used up · joined: ${i.used.join(', ')}`
                        : 'Expired'
                }
                trailing={
                  i.open && (
                    <div style={{ display: 'flex' }}>
                      <IconButton icon="content_copy" label="Copy link" onClick={() => copy(i)} />
                      <IconButton icon="share" label="Share link" onClick={() => share(i)} />
                      <IconButton
                        icon="delete"
                        label="Take back"
                        onClick={() =>
                          adminApi.revokeInvite(i.id).then(
                            (r) => (setInvites(r.invites), toast('The link doesn\u2019t work anymore')),
                            (e) => toast(errorMessage(e)),
                          )
                        }
                      />
                    </div>
                  )
                }
              />
            ))}
          </Card>

          {ext && (
            <Card
              title="Extension updates"
              action={
                <button
                  className="btn small tonal"
                  disabled={ext.running || ext.off}
                  onClick={() =>
                    adminApi.runExtensionUpdates().then(
                      (s) => setData((d) => d && { ...d, extensionUpdates: s }),
                      (e) => toast(errorMessage(e)),
                    )
                  }
                >
                  {ext.running ? <Spinner small /> : <Icon name="sync" />} Check now
                </button>
              }
            >
              {ext.off ? (
                <Row icon="block" title="Turned off on this server" sub="EXT_AUTO_UPDATE=0 is set." />
              ) : (
                <>
                  <Row
                    icon="update"
                    title="Update extensions by themselves"
                    sub="The server checks the repositories the extensions came from and installs newer builds (their signing key is checked, as with Update in Browse). Admins get a notification."
                    trailing={<Switch label="Update extensions by themselves" checked={ext.enabled} onChange={(v) => setExt({ enabled: v })} />}
                    onClick={() => setExt({ enabled: !ext.enabled })}
                  />
                  {ext.enabled && <Chips values={HOURS} value={ext.hours as number} label={(h) => (h < 24 ? `Every ${h} h` : h === 24 ? 'Daily' : 'Every 2 days')} onChange={(h) => setExt({ hours: h })} />}
                  <Row
                    icon="history"
                    title={ext.running ? 'Checking now…' : `Last checked: ${when(ext.lastRun)}`}
                    sub={
                      ext.lastResult?.error
                        ? `Failed: ${ext.lastResult.error}`
                        : ext.lastResult
                          ? [
                              `${ext.lastResult.checked ?? 0} checked`,
                              `${ext.lastResult.updated ?? 0} updated`,
                              ext.lastResult.failed ? `${ext.lastResult.failed} failed` : '',
                              ext.lastResult.repoErrors ? `${ext.lastResult.repoErrors} repositories didn't answer` : '',
                              ext.lastResult.unknownRepo ? `${ext.lastResult.unknownRepo} from an unknown repository (open Browse → Extensions once to fill it in)` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          : ext.enabled && ext.nextRun
                            ? `First check ${when(ext.nextRun)}`
                            : undefined
                    }
                  />
                </>
              )}
              {ext.pending.map((p) => (
                <Row key={p.pkg} icon="hourglass_top" title={`${p.name} ${p.to} is out`} sub={`The repository has no build the server can run yet (installed: ${p.from})`} />
              ))}
              {ext.log.slice(0, 15).map((l, n) => (
                <Row
                  key={`${l.pkg}-${l.at}-${n}`}
                  icon={l.ok ? 'check_circle' : 'error'}
                  title={`${l.name} ${l.from} → ${l.to}`}
                  sub={l.ok ? when(l.at) : `${when(l.at)} · didn't update: ${l.error}`}
                />
              ))}
            </Card>
          )}

          <Card title="Sources that failed today" action={<button className="btn small text" onClick={() => nav('/browse/health')}>Check sources</button>}>
            {data.failing.length === 0 ? (
              <Row icon="check_circle" title="No source failed in the last 24 hours" />
            ) : (
              data.failing.map((f) => (
                <Row
                  key={`${f.kind}-${f.sourceId}`}
                  icon={f.kind === 'anime' ? 'movie' : 'menu_book'}
                  title={
                    <>
                      {f.name ?? `Source ${f.sourceId}`}
                      <span className="muted">
                        {' '}
                        · failed {f.count} time{f.count === 1 ? '' : 's'}
                      </span>
                    </>
                  }
                  sub={`${ago(f.last)}${f.lastError ? ` · ${f.lastError}` : ''}`}
                />
              ))
            )}
          </Card>

          <Card
            title="Source checks"
            action={
              <button
                className="btn small tonal"
                disabled={checks.running || checks.off}
                onClick={() => adminApi.runSourceChecks().then(setChecks, (e) => toast(errorMessage(e)))}
              >
                {checks.running ? <Spinner small /> : <Icon name="network_check" />} Check now
              </button>
            }
          >
            {checks.off ? (
              <Row icon="block" title="Turned off on this server" sub="SOURCE_CHECKS=0 is set." />
            ) : (
              <Row
                icon="notification_important"
                title="Tell admins when a source breaks"
                sub="Once a day the server opens a chapter or episode from each source people here use. When one fails twice, admins get a notification."
                trailing={<Switch label="Tell admins when a source breaks" checked={checks.enabled} onChange={(v) => adminApi.setSourceChecks(v).then(setChecks, (e) => toast(errorMessage(e)))} />}
              />
            )}
            {!checks.off && <Row icon="history" title={checks.running ? 'Checking now…' : `Last checked: ${when(checks.lastRun)}`} />}
            {checks.sources.map((s) => (
              <Row
                key={`${s.kind}-${s.sourceId}`}
                icon={s.ok ? 'check_circle' : 'error'}
                title={s.name}
                sub={`${s.count} ${s.kind === 'anime' ? 'show' : 'series'}${s.count === 1 || s.kind === 'manga' ? '' : 's'} here · ${s.ok ? `works, ${ago(s.at)}` : `${s.since ? `failing since ${when(s.since)}` : ago(s.at)} · ${s.error}`}`}
              />
            ))}
          </Card>

          {data.books && (
            <Card title="People's books">
              <Row
                icon="menu_book"
                title="Space for each person's books, in MB"
                sub="EPUB and PDF files people add on the website, for their app and other browsers. 1000 MB is about 1 GB. With 0 the server takes none, and new books stay on the device they were added on. A lower number deletes nothing."
                trailing={
                  <form
                    style={{ display: 'flex', gap: 8, alignItems: 'center' }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      adminApi.setBooks(Number(new FormData(e.currentTarget).get('mb'))).then(
                        (books) => (setData((d) => d && { ...d, books }), toast('Saved')),
                        (err) => toast(errorMessage(err)),
                      );
                    }}
                  >
                    <input className="textfield" style={{ width: 110 }} name="mb" type="number" min={0} max={10000000} step={1} required defaultValue={data.books.limitMb} aria-label="Space for each person's books, in MB" />
                    <button className="btn small tonal">Save</button>
                  </form>
                }
              />
              <Row icon="folder" title={data.books.dir} sub={`Where they're kept, up to ${formatBytes(data.books.maxSize)} each. To use another folder or disk, set BOOKS_DIR on the server (docs/setup.md).`} />
            </Card>
          )}

          <VideosCard />

          <Card title="Storage">
            {data.storage.map((s) => (
              <Row key={s.label} icon="folder" title={s.label} sub={`${formatBytes(s.size)} · ${s.files.toLocaleString()} file${s.files === 1 ? '' : 's'}`} />
            ))}
            <Row icon="memory" title="Memory on the machine" sub={`${formatBytes(data.server.systemTotal - data.server.systemFree)} used of ${formatBytes(data.server.systemTotal)}`} />
          </Card>

          <Card
            title="Backups"
            action={
              <button
                className="btn small tonal"
                disabled={busy === 'backup'}
                onClick={() => {
                  setBusy('backup');
                  adminApi
                    .backup()
                    .then(
                      (r) => (setData((d) => d && { ...d, backups: r.backups }), toast('Backup made')),
                      (e) => toast(errorMessage(e)),
                    )
                    .finally(() => setBusy(''));
                }}
              >
                {busy === 'backup' ? <Spinner small /> : <Icon name="backup" />} Back up now
              </button>
            }
          >
            {data.backups.off ? (
              <Row icon="block" title="Nightly backups are off" sub="BACKUPS=0 is set." />
            ) : (
              <Row icon="schedule" title={`Next backup ${when(data.backups.nextAt)}`} sub={`The newest ${data.backups.keep} are kept`} />
            )}
            {data.backups.copy ? (
              <Row
                icon={data.backups.copy.error ? 'error' : 'content_copy'}
                title={`Second place: ${data.backups.copy.dir}`}
                sub={
                  data.backups.copy.error
                    ? `The last copy failed: ${data.backups.copy.error}`
                    : `${data.backups.copy.count} backup${data.backups.copy.count === 1 ? '' : 's'}${data.backups.copy.newest ? `, newest ${when(data.backups.copy.newest)}` : ''}${data.backups.copy.sameDisk ? ' · on the same disk as the first, so it doesn’t help if that disk fails' : ''}`
                }
              />
            ) : (
              <Row icon="content_copy" title="No second place" sub="Set BACKUP_COPY_DIR to a folder on another disk to keep a copy there too." />
            )}
            {data.backups.backups.map((b) => (
              <Row key={b.name} icon="inventory_2" title={b.name} sub={formatBytes(b.size)} />
            ))}
          </Card>
        </div>
      )}
      {noteFor && (
        <Dialog small title={`Note about ${noteFor.name}`} onClose={() => setNoteFor(null)} actions={<button className="btn text" onClick={() => setNoteFor(null)}>Done</button>}>
          <PersonNote personId={noteFor.id} autoFocus />
        </Dialog>
      )}
      {group && data && (
        <PeopleGroupDialog
          group={group === 'new' ? null : group}
          users={data.users}
          installed={data.installed}
          groupName={groupName}
          onClose={() => setGroup(null)}
          onSaved={() => (setGroup(null), load())}
        />
      )}
      {dropGroup && (
        <ConfirmDialog
          title={`Delete ${dropGroup.name}?`}
          message={`Its people go back to ${groupName(MAIN_GROUP)}, and see everyone there again. Its Everyone chat and invite links stop working, and the chat's messages are deleted.`}
          confirmLabel="Delete"
          onClose={() => setDropGroup(null)}
          onConfirm={() => adminApi.deleteGroup(dropGroup.id).then(() => (setDropGroup(null), load()), (e) => toast(errorMessage(e)))}
        />
      )}
      {newInvite && (
        <NewInviteDialog
          groups={data?.groups ?? []}
          onClose={() => setNewInvite(false)}
          onMade={(i) => {
            setInvites((list) => [i, ...(list ?? [])]);
            setNewInvite(false);
            copy(i);
          }}
        />
      )}
    </div>
  );
}

/** A new group, or an existing one's name and people (the main one has whoever isn't in another), and what's hidden from them. */
function PeopleGroupDialog({ group, users, installed, groupName, onClose, onSaved }: { group: PeopleGroup | null; users: AdminUser[]; installed: InstalledExtension[]; groupName: (id: string) => string; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(group?.name ?? '');
  const [people, setPeople] = useState(() => users.filter((u) => group && !u.admin && u.group === group.id).map((u) => u.id));
  const [hidden, setHidden] = useState(() => group?.hidden ?? []);
  const [find, setFind] = useState('');
  const [saving, setSaving] = useState(false);
  const main = group?.id === MAIN_GROUP;
  const toggle = (id: string) => setPeople((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  return (
    <Dialog
      title={group ? `Edit ${group.name}` : 'New group'}
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn text"
            disabled={saving || !name.trim()}
            onClick={() => {
              setSaving(true);
              adminApi.saveGroup(group?.id ?? null, { name, people: main ? undefined : people, hidden }).then(onSaved, (e) => (toast(errorMessage(e)), setSaving(false)));
            }}
          >
            Save
          </button>
        </>
      }
    >
      <label style={{ display: 'block', marginBottom: 12 }}>
        <div className="field-label">Name (only admins see it)</div>
        <input className="textfield" autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Group B" />
      </label>
      {!main && (
        <>
          <div className="field-label">Who is in it</div>
          {users
            .filter((u) => !u.admin)
            .map((u) => (
              <label key={u.id} className="row" style={{ padding: '8px 0' }}>
                <Avatar user={u} size={32} />
                <span className="body">
                  <span className="primary-text">{u.displayName || u.name}</span>
                  {u.group !== MAIN_GROUP && u.group !== group?.id && <span className="secondary-text"> in {groupName(u.group)} now</span>}
                </span>
                <input type="checkbox" checked={people.includes(u.id)} onChange={() => toggle(u.id)} style={{ width: 20, height: 20, accentColor: 'var(--primary)' }} />
              </label>
            ))}
          <p className="small-text muted" style={{ margin: '8px 0 0' }}>
            Chats and shares between people who end up in different groups are hidden, not deleted. They come back if you put them together again.
          </p>
        </>
      )}
      <div className="field-label" style={{ marginTop: 16 }}>Extensions hidden from them{hidden.length > 0 && ` (${hidden.length})`}</div>
      <p className="small-text muted" style={{ margin: '0 0 8px' }}>
        They don't see or open these. Series they already have from them stay in their library, but don't open on the website. Admins always see everything.
      </p>
      {installed.length > 8 && <input className="textfield" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search extensions" aria-label="Search extensions" />}
      <div style={{ maxHeight: 260, overflowY: 'auto' }}>
        {installed
          .filter((e) => e.name.toLowerCase().includes(find.trim().toLowerCase()))
          .map((e) => (
            <label key={e.pkg} className="row" style={{ padding: '8px 0' }}>
              <span className="body">
                <span className="primary-text">{e.name}</span>
                <span className="secondary-text"> {[e.lang === 'all' ? 'Multi' : e.lang, e.kind === 'anime' ? 'anime' : e.kind === 'novel' ? 'novels' : ''].filter(Boolean).join(', ')}</span>
              </span>
              <input
                type="checkbox"
                checked={hidden.includes(e.pkg)}
                onChange={() => setHidden((l) => (l.includes(e.pkg) ? l.filter((x) => x !== e.pkg) : [...l, e.pkg]))}
                style={{ width: 20, height: 20, marginRight: 4, accentColor: 'var(--primary)' }}
              />
            </label>
          ))}
        {!installed.length && <p className="small-text muted">No extensions are installed, or the runner isn't running.</p>}
      </div>
    </Dialog>
  );
}

function NewInviteDialog({ groups, onClose, onMade }: { groups: PeopleGroup[]; onClose: () => void; onMade: (i: Invite) => void }) {
  const [uses, setUses] = useState(1);
  const [days, setDays] = useState(7);
  const [note, setNote] = useState('');
  const [group, setGroup] = useState(MAIN_GROUP);
  const [saving, setSaving] = useState(false);
  return (
    <Dialog
      title="New invite link"
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn text"
            disabled={saving}
            onClick={() => {
              setSaving(true);
              adminApi.createInvite({ uses, days, note, group }).then(
                (r) => onMade(r.invite),
                (e) => (toast(errorMessage(e)), setSaving(false)),
              );
            }}
          >
            Make link
          </button>
        </>
      }
    >
      <label style={{ display: 'block', marginBottom: 12 }}>
        <div className="field-label">For (only you see this)</div>
        <input className="textfield" autoFocus maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. My brother" />
      </label>
      <div className="field-label">How many accounts it makes</div>
      <Chips values={USES} value={uses} label={(n) => String(n)} onChange={setUses} />
      <div className="field-label">Works for</div>
      <Chips values={DAYS} value={days} label={(d) => (d === 1 ? '1 day' : `${d} days`)} onChange={setDays} />
      {groups.length > 1 && (
        <>
          <div className="field-label">Puts them in</div>
          <div className="chips" style={{ padding: '4px 16px 12px' }}>
            {groups.map((g) => (
              <button key={g.id} className={`chip${g.id === group ? ' selected' : ''}`} onClick={() => setGroup(g.id)}>
                {g.name}
              </button>
            ))}
          </div>
        </>
      )}
      <p className="small-text muted" style={{ margin: 0 }}>
        The new accounts aren't admins. Anyone with the link can use it, so send it only to who it's for.
      </p>
    </Dialog>
  );
}
