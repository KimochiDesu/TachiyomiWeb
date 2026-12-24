// All pages of the chapter at once, to jump to one.
import { useEffect, useRef } from 'react';
import { useImageSrc } from '../lib/images';
import { Dialog } from './ui';

function Thumb({ src, n, here, marked, onClick }: { src: string; n: number; here: boolean; marked: boolean; onClick: () => void }) {
  const resolved = useImageSrc(src);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (here) ref.current?.scrollIntoView({ block: 'center' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <button ref={ref} type="button" className={`page-thumb${here ? ' here' : ''}`} aria-label={`Page ${n}${marked ? ', bookmarked' : ''}`} aria-current={here || undefined} onClick={onClick}>
      {resolved && <img src={resolved} alt="" loading="lazy" decoding="async" />}
      <span>
        {marked && <i className="material-symbols-rounded filled">bookmark</i>}
        {n}
      </span>
    </button>
  );
}

export function PageGrid({ pages, page, rtl, marked, onPick, onClose }: { pages: string[]; page: number; rtl: boolean; marked: Set<number>; onPick: (page: number) => void; onClose: () => void }) {
  return (
    <Dialog
      title="All pages"
      className="page-grid-dialog"
      onClose={onClose}
      actions={
        <button className="btn text" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="page-grid" style={{ direction: rtl ? 'rtl' : 'ltr' }}>
        {pages.map((p, i) => (
          <Thumb key={i} src={p} n={i + 1} here={i === page} marked={marked.has(i)} onClick={() => onPick(i)} />
        ))}
      </div>
    </Dialog>
  );
}
