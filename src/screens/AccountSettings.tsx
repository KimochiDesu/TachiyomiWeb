// Settings → Account: your picture, display name, sign-in name and password; admins also manage accounts.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckRow, ConfirmDialog, Dialog, Icon, Spinner } from '../components/ui';
import { accountApi, accountStore, avatarUrl, prepareAvatar, signOut, type AccountUser, type AppDevice, type Me } from '../lib/account';
import { errorMessage, toast } from '../lib/store';
import { syncNow } from '../lib/sync';
import { actOnReport, addEmoji, getReports, imageUrl, removeEmoji, useLoadSocial, useSocial, type Report } from '../lib/social';

const COLORS = ['#5C6BC0', '#26A69A', '#EF5350', '#AB47BC', '#FFA726', '#42A5F5', '#66BB6A', '#EC407A'];

/** Round profile picture, or the first letter on a colour picked from the account id. */
export function Avatar({ user, size = 40 }: { user: Pick<Me, 'id' | 'avatar' | 'name' | 'displayName'>; size?: number }) {
  const url = avatarUrl(user);
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);
  const style = { width: size, height: size, borderRadius: '50%', flexShrink: 0 } as const;
  if (url && !broken) return <img src={url} alt="" width={size} height={size} style={{ ...style, objectFit: 'cover' }} onError={() => setBroken(true)} />;
  let h = 0;
  for (const c of user.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const letter = (user.displayName || user.name).trim().charAt(0).toUpperCase();
  return (
    <div style={{ ...style, background: COLORS[h % COLORS.length], color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 600, fontSize: size * 0.42 }} aria-hidden>
      {letter}
    </div>
  );
}

const label = (u: { name: string; displayName: string }) => u.displayName || u.name;

/** Admins: what people reported in Social, newest first; open ones on top. */
function Reports({ users }: { users: AccountUser[] }) {
  const [reports, setReports] = useState<Report[] | null>(null);
  const [showDone, setShowDone] = useState(false);
  useEffect(() => {
    getReports().then(setReports, () => setReports([]));
  }, []);
  if (!reports) return null;
  const who = (id: string) => {
    const u = users.find((x) => x.id === id);
    return u ? label(u) : 'A removed account';
  };
  const act = async (r: Report, action: 'dismiss' | 'resolve' | 'delete-message') => {
    try {
      const done = await actOnReport(r.id, action);
      setReports((l) => l && l.map((x) => (x.id === r.id ? done : x)));
      toast(action === 'delete-message' ? 'Message deleted' : action === 'resolve' ? 'Marked as handled' : 'Dismissed');
    } catch (e) {
      toast(errorMessage(e));
    }
  };
  const open = reports.filter((r) => r.status === 'open');
  const done = reports.filter((r) => r.status !== 'open');
  const list = showDone ? [...open, ...done] : open;
  return (
    <>
      <div className="list-header">Reports{open.length ? ` (${open.length})` : ''}</div>
      {!list.length && <p className="small-text muted section">{reports.length ? 'Nothing open.' : 'Nobody reported anything.'} People report accounts and messages from Social.</p>}
      {list.map((r) => {
        const u = users.find((x) => x.id === r.user);
        return (
          <div key={r.id} className="row report-row" style={{ alignItems: 'flex-start', opacity: r.status === 'open' ? 1 : 0.6 }}>
            {u ? <Avatar user={u} size={40} /> : <Icon name="flag" />}
            <div className="body">
              <div className="primary-text">
                {who(r.user)} <span className="muted small-text">reported by {who(r.from)} · {new Date(r.at).toLocaleString()}</span>
              </div>
              {r.message && <div className="share-note">“{r.message.text}”{r.message.conversation === 'comment' ? ` (a comment on ${r.message.series || 'a series'})` : r.message.conversation === 'everyone' ? ' (in Everyone)' : r.message.conversation === 'group' ? ' (in a group)' : ' (in a private chat)'}</div>}
              <div className="secondary-text">{r.reason || 'No reason given'}</div>
              {r.status === 'open' ? (
                <div className="share-reactions">
                  {r.message && (
                    <button className="chip" onClick={() => act(r, 'delete-message')}>
                      <Icon name="delete" /> Delete message
                    </button>
                  )}
                  <button className="chip" onClick={() => act(r, 'resolve')}>
                    <Icon name="check" /> Handled
                  </button>
                  <button className="chip" onClick={() => act(r, 'dismiss')}>
                    <Icon name="close" /> Dismiss
                  </button>
                </div>
              ) : (
                <div className="secondary-text small-text">
                  {r.status === 'resolved' ? 'Handled' : 'Dismissed'}
                  {r.by && ` by ${who(r.by)}`}
                </div>
              )}
            </div>
          </div>
        );
      })}
      {!!done.length && (
        <button className="btn text" style={{ margin: '0 16px' }} onClick={() => setShowDone((v) => !v)}>
          {showDone ? 'Hide handled reports' : `Show handled reports (${done.length})`}
        </button>
      )}
    </>
  );
}

/** Admins: the server's own emojis, used as :name: in Social (messages and reactions), as on Discord. */
function ServerEmojis() {
  useLoadSocial();
  const s = useSocial();
  const [name, setName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const valid = /^[a-z0-9_]{2,32}$/.test(name);
  const add = async () => {
    if (!file || !valid) return;
    setBusy(true);
    try {
      await addEmoji(name, file);
      toast(`Added :${name}:`);
      setName('');
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="list-header">Emojis{s.emojis.length ? ` (${s.emojis.length})` : ''}</div>
      <p className="small-text muted section">The server’s own emojis: everyone can use them in Social as :name:, in messages and reactions. A square picture works best (GIFs move).</p>
      <div className="section emoji-add">
        <label className="btn tonal">
          <Icon name="add_photo_alternate" /> {file ? file.name.slice(0, 24) : 'Choose a picture'}
          <input
            ref={fileRef}
            type="file"
            hidden
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f && !name) setName(f.name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32));
            }}
          />
        </label>
        <input className="textfield" placeholder="name" aria-label="Emoji name" value={name} maxLength={32} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))} />
        <button className="btn filled" disabled={busy || !file || !valid} onClick={add}>
          Add
        </button>
      </div>
      {s.emojis.map((e) => (
        <div key={e.name} className="row" style={{ cursor: 'default' }}>
          <img className="custom-emoji" src={imageUrl(e.image)} alt="" style={{ width: 32, height: 32 }} />
          <div className="body">
            <div className="primary-text">:{e.name}:</div>
          </div>
          <button
            className="icon-btn"
            title={`Remove :${e.name}:`}
            aria-label={`Remove :${e.name}:`}
            onClick={() => {
              if (confirm(`Remove :${e.name}:? Messages that use it show the name instead.`)) removeEmoji(e.name).catch((err) => toast(errorMessage(err)));
            }}
          >
            <Icon name="delete" />
          </button>
        </div>
      ))}
    </>
  );
}

function Row({ title, sub, icon, onClick, trailing, lead }: { title: ReactNode; sub?: ReactNode; icon?: string; onClick?: () => void; trailing?: ReactNode; lead?: ReactNode }) {
  return (
    <div className="row" onClick={onClick} style={onClick ? undefined : { cursor: 'default' }}>
      {lead ?? (icon && <Icon name={icon} className="lead" />)}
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

function Field({ label: l, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label style={{ display: 'block', marginBottom: 12 }}>
      <div className="field-label">{l}</div>
      <input className="textfield" style={{ width: '100%' }} {...props} />
    </label>
  );
}

/** A small form in a dialog: runs `save`, shows its error, closes when it worked. */
function FormDialog({ title, saveLabel = 'Save', onClose, save, children, danger }: { title: string; saveLabel?: string; onClose: () => void; save: () => Promise<unknown>; children: ReactNode; danger?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await save();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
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
          <button className="btn text" disabled={busy} onClick={submit} style={danger ? { color: 'var(--error)' } : undefined}>
            {busy ? <Spinner small /> : saveLabel}
          </button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {children}
        {error && <p className="error-text small-text" style={{ margin: '4px 0 0' }}>{error}</p>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

type Open =
  | null
  | 'displayName'
  | 'name'
  | 'password'
  | 'signOut'
  | 'add'
  | { user: AccountUser; action: 'menu' | 'password' | 'rename' | 'remove' };

export default function AccountSettings() {
  const { me, admin, accounts, loaded } = accountStore.use();
  const nav = useNavigate();
  const [users, setUsers] = useState<AccountUser[] | null>(null);
  const [apps, setApps] = useState<AppDevice[] | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [newAdmin, setNewAdmin] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!accounts) return;
    accountApi.get().then(
      (r) => {
        setApps(r.apps ?? []);
        if (admin) setUsers(r.users ?? null);
      },
      (e) => toast(errorMessage(e)),
    );
  }, [admin, accounts]);

  if (!loaded) return <Spinner />;
  if (!accounts || !me)
    return <p className="section muted">This server has no accounts. Add one on the server with node server/users.mjs add &lt;name&gt;.</p>;

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setDraft((d) => ({ ...d, [k]: e.target.value }));
  const show = (o: Open) => {
    setDraft(o === 'displayName' ? { displayName: me.displayName } : o === 'name' ? { name: me.name } : typeof o === 'object' && o?.action === 'rename' ? { name: o.user.name } : {});
    setNewAdmin(false);
    setOpen(o);
  };
  const close = () => setOpen(null);
  const newPassword = () => {
    if ((draft.password ?? '').length < 8) throw new Error('Use at least 8 characters');
    if (draft.password !== draft.again) throw new Error("The new passwords don't match");
    return draft.password;
  };

  const pickPicture = async (file?: File) => {
    if (!file) return;
    setUploading(true);
    try {
      await accountApi.setAvatar(await prepareAvatar(file));
      toast('Picture updated');
    } catch (e) {
      toast(`Couldn't change the picture: ${errorMessage(e)}`);
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const target = typeof open === 'object' && open ? open.user : null;
  const action = typeof open === 'object' && open ? open.action : null;

  return (
    <>
      <div className="section" style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '20px 16px' }}>
        <button
          onClick={() => fileInput.current?.click()}
          title="Change picture"
          style={{ position: 'relative', border: 0, padding: 0, background: 'none', cursor: 'pointer', borderRadius: '50%' }}
        >
          <Avatar user={me} size={72} />
          <span
            style={{ position: 'absolute', right: -2, bottom: -2, width: 28, height: 28, borderRadius: '50%', background: 'var(--primary)', color: 'var(--on-primary)', display: 'grid', placeItems: 'center' }}
          >
            {uploading ? <Spinner small /> : <Icon name="photo_camera" style={{ fontSize: 18 }} />}
          </span>
        </button>
        <input ref={fileInput} hidden type="file" accept="image/*" onChange={(e) => pickPicture(e.target.files?.[0])} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 20, fontWeight: 500 }}>{label(me)}</div>
          <div className="secondary-text">
            @{me.name}
            {me.admin && ' · admin'}
          </div>
          {me.avatar > 0 && (
            <button className="btn text small" style={{ marginLeft: -12 }} onClick={() => accountApi.removeAvatar().then(() => toast('Picture removed'), (e) => toast(errorMessage(e)))}>
              Remove picture
            </button>
          )}
        </div>
      </div>

      <div className="list-header">Profile</div>
      <Row icon="badge" title="Display name" sub={me.displayName || 'Not set: your sign-in name is shown'} onClick={() => show('displayName')} />
      <Row icon="alternate_email" title="Sign-in name" sub={`${me.name} · used to sign in`} onClick={() => show('name')} />
      <Row icon="password" title="Change password" sub="Signs your other devices out" onClick={() => show('password')} />
      <Row icon="logout" title="Sign out" sub="Your library stays synced on the server" onClick={() => show('signOut')} />

      <div className="list-header">Devices</div>
      {apps === null && <Spinner small />}
      {apps?.length === 0 && (
        <Row icon="smartphone" title="No devices signed in" sub="In the app: sign in during its welcome setup, or at the top of its More tab" />
      )}
      {apps?.map((a, i) => (
        <Row key={i} icon={a.browser && !/Android|iPhone/.test(a.device) ? 'computer' : 'smartphone'} title={a.browser ? a.device : `${a.device || 'Android device'} (app)`} sub={a.here ? 'This browser' : a.seen ? `Last used ${new Date(a.seen).toLocaleDateString()}` : `Signed in ${new Date(a.created).toLocaleDateString()}`} />
      ))}
      {apps?.some((a) => !a.here) && (
        <Row
          icon="phonelink_erase"
          title="Sign out all other devices"
          sub="Phones and browsers stop syncing until you sign in again. Changing your password does this too."
          onClick={() =>
            accountApi.signOutApps().then(
              (r) => {
                setApps(r.apps);
                toast('Devices signed out');
              },
              (e) => toast(errorMessage(e)),
            )
          }
        />
      )}

      {admin && (
        <>
          <div className="list-header">Accounts on this server</div>
          {users === null && <Spinner small />}
          {users?.map((u) => (
            <Row
              key={u.id}
              lead={<Avatar user={u} size={40} />}
              title={
                <>
                  {label(u)}
                  {u.name === me.name && <span className="muted"> (you)</span>}
                </>
              }
              sub={`@${u.name}${u.admin ? ' · admin' : ''}`}
              onClick={() => show({ user: u, action: 'menu' })}
              trailing={<Icon name="more_vert" className="muted" />}
            />
          ))}
          <Row icon="person_add" title="Add account" sub="Only admins can add accounts" onClick={() => show('add')} />
          <Row icon="add_link" title="Invite someone" sub="A link they open to make their own account" onClick={() => nav('/more/admin')} />
          <p className="small-text muted section">
            Everyone has their own library, history and reading progress. Extensions are shared; only admins install and remove them.
          </p>
          {users && <Reports users={users} />}
          {users && <ServerEmojis />}
        </>
      )}

      {open === 'displayName' && (
        <FormDialog title="Display name" onClose={close} save={() => accountApi.setDisplayName(draft.displayName ?? '')}>
          <Field label="Shown in the app (optional)" autoFocus maxLength={40} value={draft.displayName ?? ''} onChange={set('displayName')} placeholder={me.name} />
        </FormDialog>
      )}
      {open === 'name' && (
        <FormDialog
          title="Sign-in name"
          onClose={close}
          save={async () => {
            await accountApi.changeName(draft.current ?? '', (draft.name ?? '').trim().toLowerCase());
            toast('Name changed. Use it the next time you sign in.');
          }}
        >
          <Field label="New sign-in name" autoFocus autoCapitalize="none" autoComplete="username" spellCheck={false} value={draft.name ?? ''} onChange={set('name')} />
          <Field label="Current password" type="password" autoComplete="current-password" value={draft.current ?? ''} onChange={set('current')} />
          <p className="small-text muted">a–z, 0–9, - and _. Your other devices are signed out.</p>
        </FormDialog>
      )}
      {open === 'password' && (
        <FormDialog
          title="Change password"
          onClose={close}
          save={async () => {
            await accountApi.changePassword(draft.current ?? '', newPassword());
            toast('Password changed. Your other devices are signed out.');
          }}
        >
          <input type="text" name="username" autoComplete="username" value={me.name} readOnly hidden />
          <Field label="Current password" type="password" autoFocus autoComplete="current-password" value={draft.current ?? ''} onChange={set('current')} />
          <Field label="New password" type="password" autoComplete="new-password" value={draft.password ?? ''} onChange={set('password')} />
          <Field label="New password again" type="password" autoComplete="new-password" value={draft.again ?? ''} onChange={set('again')} />
        </FormDialog>
      )}
      {open === 'signOut' && (
        <ConfirmDialog
          title="Sign out"
          message="Your library stays synced on the server. Sign in again on this device to keep reading."
          confirmLabel="Sign out"
          onClose={close}
          onConfirm={async () => {
            await syncNow().catch(() => {});
            signOut();
          }}
        />
      )}
      {open === 'add' && (
        <FormDialog
          title="Add account"
          saveLabel="Add"
          onClose={close}
          save={async () => {
            const name = (draft.name ?? '').trim().toLowerCase();
            const r = await accountApi.addUser(name, newPassword(), newAdmin);
            setUsers(r.users);
            toast(`Added ${name}. Give them the name and password to sign in.`);
          }}
        >
          <Field label="Sign-in name" autoFocus autoCapitalize="none" autoComplete="off" spellCheck={false} value={draft.name ?? ''} onChange={set('name')} />
          <Field label="Password" type="password" autoComplete="new-password" value={draft.password ?? ''} onChange={set('password')} />
          <Field label="Password again" type="password" autoComplete="new-password" value={draft.again ?? ''} onChange={set('again')} />
          <CheckRow label="Admin" sub="Can manage accounts and extensions" checked={newAdmin} onChange={setNewAdmin} />
        </FormDialog>
      )}
      {target && action === 'menu' && (
        <Dialog title={`${label(target)} (@${target.name})`} small flush onClose={close} actions={<button className="btn text" onClick={close}>Close</button>}>
          {target.name !== me.name && <Row icon="lock_reset" title="Set a new password" sub="Signs their devices out" onClick={() => show({ user: target, action: 'password' })} />}
          <Row icon="edit" title="Change sign-in name" onClick={() => show({ user: target, action: 'rename' })} />
          <Row
            icon={target.admin ? 'remove_moderator' : 'add_moderator'}
            title={target.admin ? 'Remove admin' : 'Make admin'}
            sub={target.admin ? 'Can no longer manage accounts and extensions' : 'Can manage accounts and extensions'}
            onClick={async () => {
              try {
                const r = await accountApi.updateUser(target.name, { admin: !target.admin });
                setUsers(r.users);
                close();
              } catch (e) {
                toast(errorMessage(e));
              }
            }}
          />
          {target.name !== me.name && <Row icon="person_remove" title={<span className="error-text">Remove account</span>} onClick={() => show({ user: target, action: 'remove' })} />}
        </Dialog>
      )}
      {target && action === 'password' && (
        <FormDialog
          title={`New password for ${target.name}`}
          onClose={close}
          save={async () => {
            const r = await accountApi.updateUser(target.name, { password: newPassword() });
            setUsers(r.users);
            toast(`Password changed for ${target.name}`);
          }}
        >
          <Field label="New password" type="password" autoFocus autoComplete="new-password" value={draft.password ?? ''} onChange={set('password')} />
          <Field label="New password again" type="password" autoComplete="new-password" value={draft.again ?? ''} onChange={set('again')} />
        </FormDialog>
      )}
      {target && action === 'rename' && (
        <FormDialog
          title={`Rename ${target.name}`}
          onClose={close}
          save={async () => {
            const r = await accountApi.updateUser(target.name, { name: (draft.name ?? '').trim().toLowerCase() });
            setUsers(r.users);
            toast('Renamed. They sign in with the new name now.');
          }}
        >
          <Field label="New sign-in name" autoFocus autoCapitalize="none" spellCheck={false} value={draft.name ?? ''} onChange={set('name')} />
          <p className="small-text muted">Their library moves along; their devices are signed out.</p>
        </FormDialog>
      )}
      {target && action === 'remove' && (
        <FormDialog
          title={`Remove ${target.name}?`}
          saveLabel="Remove"
          danger
          onClose={close}
          save={async () => {
            const r = await accountApi.removeUser(target.name);
            setUsers(r.users);
            toast(`Removed ${target.name}`);
          }}
        >
          <p style={{ margin: 0 }}>They can't sign in any more. Their synced library stays on the server's disk until you delete it there.</p>
        </FormDialog>
      )}
    </>
  );
}
