// More → Journal: what you began and what you finished, month by month.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cover } from '../components/manga';
import { Empty, Spinner, TopBar } from '../components/ui';
import { animePath } from '../lib/anime';
import { journal, type Leftover } from '../lib/days';
import { loadLeftovers } from '../lib/leftover';
import { mangaPath } from '../lib/routes';

function Covers({ label, items }: { label: string; items: Leftover[] }) {
  if (!items.length) return null;
  return (
    <>
      <div className="muted small-text journal-label">
        {label} {items.length}
      </div>
      <div className="journal-covers">
        {items.map((x) => (
          <Link key={x.id} to={x.kind === 'anime' ? animePath(x.id) : mangaPath(x.id)} title={x.title}>
            <Cover src={x.cover} alt={x.title} className="cover" />
          </Link>
        ))}
      </div>
    </>
  );
}

export default function Journal() {
  const [months, setMonths] = useState<ReturnType<typeof journal<Leftover>> | null>(null);
  useEffect(() => void loadLeftovers().then((all) => setMonths(journal(all)), () => setMonths([])), []);
  return (
    <div className="no-nav-page">
      <TopBar back title="Journal" subtitle="What you began and finished" />
      <div className="narrow">
        {!months ? (
          <Spinner />
        ) : !months.length ? (
          <Empty message="Read or watch something, and it starts here" />
        ) : (
          <>
            {months.map((m) => (
              <section key={m.month} className="journal-month">
                <h2>{new Date(m.month).toLocaleDateString([], { month: 'long', year: 'numeric' })}</h2>
                <Covers label="Finished" items={m.finished} />
                <Covers label="Began" items={m.began} />
              </section>
            ))}
            <p className="muted small-text" style={{ padding: '0 16px 24px' }}>
              From the history of what's in your library. A chapter you read again counts for the later time. Finished: it has ended and you've read all of it.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
