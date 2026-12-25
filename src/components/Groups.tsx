// Group chats: making one, and who's in it (server/social.mjs, /groups).
import { useRef, useState } from 'react';
import { changeGroup, lastSeenText, makeGroup, personById, personName, uploadImage, useSocial, type Group, type Person } from '../lib/social';
import { errorMessage, toast } from '../lib/store';
import { GroupIcon, PersonAvatar } from './SocialBits';
import { CheckRow, ConfirmDialog, Dialog, Icon, IconButton } from './ui';

function People({ people, chosen, onChange }: { people: Person[]; chosen: string[]; onChange: (ids: string[]) => void }) {
  return (
    <>
      {people.map((p) => (
        <CheckRow key={p.id} label={personName(p)} sub={`@${p.name}`} checked={chosen.includes(p.id)} onChange={(v) => onChange(v ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))} />
      ))}
    </>
  );
}
const byName = (a: Person, b: Person) => personName(a).localeCompare(personName(b));

export function NewGroupDialog({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const s = useSocial();
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      const g = await makeGroup(name, chosen);
      onClose();
      onMade(g.id);
    } catch (e) {
      toast(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="New group"
      flush
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button className="btn text" disabled={busy || !name.trim() || !chosen.length} onClick={make}>
            Create
          </button>
        </>
      }
    >
      <div style={{ padding: '0 24px 8px' }}>
        <input className="textfield" style={{ width: '100%' }} autoFocus maxLength={60} placeholder="Name of the group" aria-label="Name of the group" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <People people={s.people.filter((p) => p.id !== s.me).sort(byName)} chosen={chosen} onChange={setChosen} />
    </Dialog>
  );
}

export function GroupDialog({ group, onClose }: { group: Group; onClose: () => void }) {
  const s = useSocial();
  const [name, setName] = useState(group.name);
  const [adding, setAdding] = useState<string[] | null>(null);
  const [asking, setAsking] = useState<string | null>(null); // who to remove (me: leave)
  const [busy, setBusy] = useState(false);
  const owner = group.owner === s.me;
  const run = (change: Parameters<typeof changeGroup>[1], then?: () => void) => {
    setBusy(true);
    changeGroup(group.id, change)
      .then(then, (e) => toast(errorMessage(e)))
      .finally(() => setBusy(false));
  };
  if (asking)
    return (
      <ConfirmDialog
        title={asking === s.me ? `Leave ${group.name}?` : `Remove ${personName(personById(asking))}?`}
        message={asking === s.me ? (group.members.length === 1 ? "You're the last one in it: the group and its messages are deleted." : 'You stop getting its messages. Someone in it can add you again.') : 'They no longer see this group or its messages.'}
        confirmLabel={asking === s.me ? 'Leave' : 'Remove'}
        onClose={() => setAsking(null)}
        onConfirm={() => run({ remove: [asking] }, asking === s.me ? onClose : () => setAsking(null))}
      />
    );
  const pick = useRef<HTMLInputElement>(null);
  const setPicture = async (f: File) => {
    setBusy(true);
    try {
      await changeGroup(group.id, { image: await uploadImage(f) });
    } catch (e) {
      toast(errorMessage(e));
    }
    setBusy(false);
  };
  const outside = s.people.filter((p) => !group.members.includes(p.id)).sort(byName);
  if (adding)
    return (
      <Dialog
        title="Add people"
        flush
        onClose={() => setAdding(null)}
        actions={
          <>
            <button className="btn text" onClick={() => setAdding(null)}>
              Cancel
            </button>
            <button className="btn text" disabled={busy || !adding.length} onClick={() => run({ add: adding }, () => setAdding(null))}>
              Add
            </button>
          </>
        }
      >
        <p className="muted small-text" style={{ padding: '0 24px' }}>
          They also see what was written before.
        </p>
        <People people={outside} chosen={adding} onChange={setAdding} />
      </Dialog>
    );
  return (
    <Dialog
      title={owner ? 'Group' : group.name}
      flush
      onClose={onClose}
      actions={
        <>
          {!group.everyone && (
            <button className="btn text" style={{ marginRight: 'auto' }} onClick={() => setAsking(s.me)}>
              Leave
            </button>
          )}
          <button className="btn text" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      {owner && (
        <form
          style={{ display: 'flex', gap: 8, padding: '0 24px 8px' }}
          onSubmit={(e) => {
            e.preventDefault();
            run({ name }, () => toast('Group renamed'));
          }}
        >
          <input className="textfield" style={{ flex: 1, minWidth: 0 }} maxLength={60} aria-label="Name of the group" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn text" disabled={busy || !name.trim() || name.trim() === group.name}>
            Rename
          </button>
        </form>
      )}
      {owner && (
        <div className="group-picture">
          <GroupIcon group={group} />
          <button type="button" className="btn text" disabled={busy} onClick={() => pick.current?.click()}>
            {group.image ? 'Change the picture' : 'Add a picture'}
          </button>
          {group.image && (
            <button type="button" className="btn text" disabled={busy} onClick={() => run({ image: null })}>
              Remove it
            </button>
          )}
          <input
            ref={pick}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void setPicture(f);
            }}
          />
        </div>
      )}
      {!group.everyone && outside.length > 0 && (
        <div className="row" onClick={() => setAdding([])}>
          <Icon name="person_add" className="lead" />
          <div className="body">Add people</div>
        </div>
      )}
      {group.members.map((id) => {
        const p = personById(id);
        return (
          <div key={id} className="row" style={{ cursor: 'default' }}>
            <PersonAvatar person={p} />
            <div className="body">
              <div className="primary-text">{id === s.me ? 'You' : personName(p)}</div>
              <div className="secondary-text">{id === group.owner ? 'Runs the group' : p ? lastSeenText(p) : ''}</div>
            </div>
            {owner && id !== s.me && <IconButton icon="person_remove" label={`Remove ${personName(p)}`} onClick={() => setAsking(id)} />}
          </div>
        );
      })}
    </Dialog>
  );
}
