// The colors of the video, softly around it: a tiny copy of the picture, blurred by the browser.
import { useEffect, useRef } from 'react';

export function Glow({ video }: { video: React.RefObject<HTMLVideoElement> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current;
    const g = c?.getContext('2d');
    if (!c || !g) return;
    // each new picture is laid thinly over the last ones, so cuts fade instead of flashing
    const t = setInterval(() => {
      const v = video.current;
      if (!v || v.readyState < 2 || document.hidden || document.fullscreenElement) return;
      g.globalAlpha = 0.25;
      g.drawImage(v, 0, 0, c.width, c.height);
    }, 120);
    return () => clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={canvas} className="watch-glow" width={32} height={18} aria-hidden />;
}
