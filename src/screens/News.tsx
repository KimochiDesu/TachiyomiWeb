// More → What's new: the news as a list, each to look at by itself, or all of them as a tour.
import { useEffect } from 'react';
import { Icon, TopBar } from '../components/ui';
import { seenNews, STEPS, tourStore } from '../lib/tour';

export default function News() {
  useEffect(seenNews, []);
  return (
    <div className="no-nav-page">
      <TopBar back title="What's new" />
      <div className="narrow">
        <div className="news-top">
          <button className="btn filled" onClick={() => tourStore.set(0)}>
            <Icon name="tour" /> Show me around
          </button>
          <span className="muted small-text">{STEPS.length} short stops. Close it whenever you like.</span>
        </div>
        {STEPS.map((s, i) => (
          <button key={s.title} type="button" className="row entry-row" onClick={() => tourStore.set(i)}>
            <Icon name={s.icon} className="lead" style={{ color: 'var(--primary)' }} />
            <span className="body">
              <span className="primary-text">{s.title}</span>
              <span className="secondary-text small-text wrap">{s.text}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
