// The letters at the side of a long list: tap one, or slide along them.
import { useState } from 'react';

export function LetterStrip({ letters, onGo }: { letters: [string, number][]; onGo: (index: number) => void }) {
  const [at, setAt] = useState<string | null>(null);
  const slide = (e: React.PointerEvent) => {
    if (!e.buttons && e.type === 'pointermove') return;
    const letter = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-letter]')?.dataset.letter;
    if (!letter || letter === at) return;
    setAt(letter);
    onGo(letters.find(([l]) => l === letter)![1]);
  };
  return (
    <div
      className="letters"
      role="group"
      aria-label="Jump to a letter"
      onPointerDown={(e) => {
        // so that a finger sliding over the others is told to them too
        (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
        slide(e);
      }}
      onPointerMove={slide}
      onPointerUp={() => setAt(null)}
      onPointerLeave={() => setAt(null)}
    >
      {letters.map(([l, i]) => (
        <button key={l} type="button" data-letter={l} className={at === l ? 'on' : undefined} aria-label={l === '#' ? 'Numbers and signs' : l} onClick={(e) => e.detail === 0 && onGo(i)}>
          {l}
        </button>
      ))}
      {at && <span className="letter-big">{at}</span>}
    </div>
  );
}
