// How long a marathon takes: so many episodes, at a speed, with or without their openings and endings.
export interface Plan {
  episodes: number;
  /** of one episode */
  seconds: number;
  speed: number;
  /** leave out openings and endings: a minute and a half each */
  skip: boolean;
  /** ten minutes after every third episode */
  breaks: boolean;
}

/** of one episode, in ms */
const one = (p: Plan) => ((p.skip && p.seconds > 15 * 60 ? p.seconds - 180 : p.seconds) / p.speed) * 1000;

export function marathonMs(p: Plan) {
  if (p.episodes <= 0) return 0;
  return p.episodes * one(p) + (p.breaks ? Math.floor((p.episodes - 1) / 3) * 600e3 : 0);
}

/** With a few hours an evening: how many episodes fit in one, and how many evenings it takes. */
export function evenings(p: Plan, hours: number) {
  let each = 0;
  while (each < p.episodes && marathonMs({ ...p, episodes: each + 1 }) <= hours * 3600e3) each++;
  return { each, days: each ? Math.ceil(p.episodes / each) : 0 };
}
