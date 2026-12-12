import { useState } from 'react';
import { TopBar } from '../components/ui';
import { errorMessage, toast } from '../lib/store';
import { APP_VERSION, checkForUpdate, useVersionInfo, type VersionInfo } from '../lib/version';
import { LogoHeader } from './More';

/** What the last check for a newer release found. */
function updateStatus(v: VersionInfo | null, checking: boolean): string {
  if (checking) return 'Checking…';
  if (!v?.checkedAt) return 'Not checked yet: your server checks GitHub once a day';
  const when = new Date(v.checkedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  if (v.error && !v.latest) return `Couldn't check (${v.error}), ${when}`;
  if (v.newer) return `Tachiyomi Web ${v.latest} is out: tap to see what's new`;
  return `Up to date, checked ${when}`;
}

export default function About() {
  const [info, setInfo] = useVersionInfo();
  const [checking, setChecking] = useState(false);
  const check = async () => {
    if (info?.newer && info.url) return void window.open(info.url, '_blank', 'noopener');
    setChecking(true);
    try {
      setInfo(await checkForUpdate());
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setChecking(false);
    }
  };
  const link = (label: string, href: string, sub?: string) => (
    <a className="row" href={href} target="_blank" rel="noopener">
      <div className="body">
        <div className="primary-text">{label}</div>
        {sub && <div className="secondary-text">{sub}</div>}
      </div>
    </a>
  );
  return (
    <div className="no-nav-page">
      <TopBar back title="About" />
      <div className="narrow">
        <LogoHeader />
        <div className="row" style={{ cursor: 'default' }}>
          <div className="body">
            <div className="primary-text">Version</div>
            <div className="secondary-text">
              Tachiyomi Web {APP_VERSION}
              {info && info.version !== APP_VERSION && ` (server ${info.version}: reload the page to get it)`}
            </div>
          </div>
        </div>
        {info?.admin && (
          <div className="row" onClick={() => void check()}>
            <div className="body">
              <div className="primary-text">Check for updates</div>
              <div className="secondary-text wrap" style={info.newer ? { color: 'var(--primary)' } : undefined}>
                {updateStatus(info, checking)}
              </div>
            </div>
          </div>
        )}
        {link('Tachiyomi Web on GitHub', 'https://github.com/KimochiDesu/TachiyomiWeb', 'Releases, the Android app and the server to host yourself')}
        <div className="row" style={{ cursor: 'default' }}>
          <div className="body">
            <div className="primary-text">Based on</div>
            <div className="secondary-text wrap">
              TachiyomiSY by jobobby04, a fork of Mihon / Tachiyomi. A web version of the app: library, updates, history, browse, reader, downloads, categories,
              statistics and backups run in your browser.
            </div>
          </div>
        </div>
        {link('TachiyomiSY on GitHub', 'https://github.com/jobobby04/TachiyomiSY')}
        {link('Mihon', 'https://mihon.app')}
        {link('Open source licenses', 'https://github.com/jobobby04/TachiyomiSY/blob/master/LICENSE', 'Apache License 2.0')}
        <p className="small-text muted section" style={{ marginTop: 24 }}>
          Tachiyomi Web isn't affiliated with any content provider. Content comes from the sources you choose to use.
        </p>
      </div>
    </div>
  );
}
