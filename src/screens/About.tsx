import { TopBar } from '../components/ui';
import { LogoHeader } from './More';

export default function About() {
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
            <div className="secondary-text">Tachiyomi Web 1.0.0</div>
          </div>
        </div>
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
