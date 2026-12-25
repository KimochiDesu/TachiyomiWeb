// The tour of what's new: a card at the bottom, and a ring around what it's about. The page stays yours to use.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { STEPS, tourStore } from '../lib/tour';
import { Icon, IconButton } from './ui';

export function Tour() {
  const at = tourStore.use();
  return at === null ? null : <Card at={at} />;
}

function Card({ at }: { at: number }) {
  const nav = useNavigate();
  const step = STEPS[at];
  const [ring, setRing] = useState<DOMRect | null>(null);
  const stop = () => tourStore.set(null);
  useEffect(() => {
    if (step.to) nav(step.to);
    setRing(null);
    if (!step.at) return;
    // the page may still be loading, and it scrolls
    let shown = false;
    const look = () => {
      const el = document.querySelector(step.at!);
      if (el && !shown) {
        shown = true;
        const r = el.getBoundingClientRect();
        if (r.top < 0 || r.bottom > innerHeight - 220) el.scrollIntoView({ block: 'center' });
      }
      setRing(el?.getBoundingClientRect() ?? null);
    };
    const timer = setInterval(look, 200);
    return () => clearInterval(timer);
  }, [at]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.scrim, .menu-backdrop')) return;
      e.preventDefault();
      e.stopPropagation();
      stop();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return (
    <>
      {ring && ring.width > 0 && <div className="tour-ring" style={{ left: ring.left - 6, top: ring.top - 6, width: ring.width + 12, height: ring.height + 12 }} />}
      <section className="tour" role="region" aria-label="What's new" aria-live="polite">
        <Icon name={step.icon} />
        <div>
          <b>{step.title}</b>
          <p>{step.text}</p>
        </div>
        <IconButton icon="close" label="End the tour" onClick={stop} />
        <div className="tour-foot">
          <span className="muted small-text">
            {at + 1} of {STEPS.length}
          </span>
          <span style={{ flex: 1 }} />
          {at > 0 && (
            <button className="btn text" onClick={() => tourStore.set(at - 1)}>
              Back
            </button>
          )}
          <button className="btn filled" onClick={() => (at + 1 < STEPS.length ? tourStore.set(at + 1) : stop())}>
            {at + 1 < STEPS.length ? 'Next' : 'Done'}
          </button>
        </div>
      </section>
    </>
  );
}
