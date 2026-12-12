import { useState } from 'react';
import { ConfirmDialog, Dialog, Empty, Icon, IconButton, TopBar } from '../components/ui';
import { addRepo, loadRepos, removeRepo, repoStore } from '../lib/repos';
import { errorMessage, toast } from '../lib/store';
import { useSettings } from '../settings';

export default function ExtensionRepos() {
  const { extensionRepos } = useSettings();
  const state = repoStore.use();
  const [adding, setAdding] = useState(false);
  const [remove, setRemove] = useState<string | null>(null);

  return (
    <div className="no-nav-page">
      <TopBar
        back
        title="Extension repos"
        actions={<IconButton icon="refresh" label="Refresh repos" disabled={state.loading} onClick={() => loadRepos(true).then(() => toast('Repos refreshed'))} />}
      />
      {state.loading && (
        <div className="progress-bar indeterminate" style={{ borderRadius: 0 }}>
          <div />
        </div>
      )}
      {!extensionRepos.length && <Empty message="No repos yet. Tachiyomi Web doesn't come with any: add the index URL of a Mihon/Tachiyomi extension repo you trust." />}
      <div className="list narrow" style={{ paddingBottom: 96 }}>
        {extensionRepos.map((url) => {
          const r = state.repos[url];
          const err = state.errors[url];
          return (
            <div className="row" key={url} style={{ cursor: 'default' }}>
              {r?.icon ? (
                <img src={r.icon} alt="" width={40} height={40} style={{ borderRadius: 10 }} />
              ) : (
                <Icon name="dns" className="lead" />
              )}
              <div className="body">
                <div className="primary-text">{r?.name ?? new URL(url).pathname.split('/')[1]}</div>
                <div className="secondary-text">{url}</div>
                {r && <div className="secondary-text">{r.extensions.length} extensions{r.fingerprint ? ` · key ${r.fingerprint.slice(0, 8)}…` : ''}</div>}
                {err && <div className="secondary-text error-text">{err}</div>}
              </div>
              {r?.website && <IconButton icon="public" label="Website" onClick={() => window.open(r.website, '_blank', 'noopener')} />}
              <IconButton
                icon="content_copy"
                label="Copy URL"
                onClick={async () => {
                  await navigator.clipboard.writeText(url);
                  toast('Copied');
                }}
              />
              <IconButton icon="delete" label="Remove repo" onClick={() => setRemove(url)} />
            </div>
          );
        })}
      </div>
      <button className="fab no-nav" onClick={() => setAdding(true)}>
        <Icon name="add" /> Add
      </button>
      {adding && <AddRepoDialog onClose={() => setAdding(false)} />}
      {remove && (
        <ConfirmDialog
          title="Delete repo"
          message={`Do you wish to delete the repo "${state.repos[remove]?.name ?? remove}"?`}
          confirmLabel="Delete"
          onClose={() => setRemove(null)}
          onConfirm={() => removeRepo(remove)}
        />
      )}
    </div>
  );
}

function AddRepoDialog({ onClose }: { onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const add = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const r = await addRepo(url);
      toast(`Added ${r.name} (${r.extensions.length} extensions)`);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Add repo"
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button className="btn text" onClick={add} disabled={!url.trim() || busy}>
            Add
          </button>
        </>
      }
    >
      <p style={{ marginTop: 0 }}>Add a Mihon/Tachiyomi extension repo by the URL of its index (index.pb or index.min.json).</p>
      <input
        className="textfield"
        autoFocus
        placeholder="https://raw.githubusercontent.com/…/repo/index.pb"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && add()}
      />
      {error && <p className="error-text small-text">{error}</p>}
    </Dialog>
  );
}
