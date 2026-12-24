// The game everyone on the server plays together (Social → Games); chat's own guessing games are in server/social.mjs.
//   GET  /__social/daily        Cover of the day: { day, next, max, image, tries, done, won, title?, hint?, streak, best,
//                               players: [{ id, tries, won }] } (players: those done, once you are)
//   POST /__social/daily        { guess }  -> the same
import { hintOf, isTitle, pickCover } from './covergame.mjs';

const TRIES = 6;
const HINT_AFTER = 3;
const KEEP_PAST = 60; // covers not shown again

/** the server's own date: "2026-12-25" */
const dayOf = (d = new Date()) => d.toLocaleDateString('en-CA');
const yesterday = () => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return dayOf(d);
};

/** Someone's streak after playing `day`. */
export function afterDay(s, day, before, won) {
  const streak = won ? (s?.last === before ? s.streak : 0) + 1 : 0;
  return { streak, best: Math.max(s?.best ?? 0, streak), last: day };
}

let making = null; // today's cover, while it's being fetched
async function today({ data, save, keepImage, dropImage }) {
  if (data.daily?.day === dayOf()) return data.daily;
  making ??= (async () => {
    const c = await pickCover(data.dailyPast);
    if (!c) throw new Error('No cover to guess: nobody here has a series whose cover can be shown');
    dropImage(data.daily?.image);
    data.daily = { day: dayOf(), title: c.title, image: keepImage(c), players: {} };
    data.dailyPast = [...data.dailyPast, c.title].slice(-KEEP_PAST);
    save();
    return data.daily;
  })().finally(() => (making = null));
  return making;
}

function dailyView(data, me) {
  const d = data.daily;
  const mine = d.players[me] ?? { tries: [] };
  const s = data.dailyStreaks[me];
  const running = s && (s.last === d.day || s.last === yesterday());
  const next = new Date();
  next.setHours(24, 0, 0, 0);
  return {
    day: d.day,
    next: next.getTime(),
    max: TRIES,
    image: d.image,
    tries: mine.tries,
    done: !!mine.done,
    won: !!mine.won,
    ...(mine.done ? { title: d.title } : mine.tries.length >= HINT_AFTER && { hint: hintOf(d.title) }),
    streak: running ? s.streak : 0,
    best: s?.best ?? 0,
    players: mine.done ? Object.entries(d.players).filter(([, p]) => p.done).map(([id, p]) => ({ id, tries: p.tries.length, won: !!p.won })) : [],
  };
}

export async function handleDaily(ctx, me, body) {
  const d = await today(ctx);
  if (!body) return dailyView(ctx.data, me);
  const mine = d.players[me] ?? { tries: [] };
  const guess = typeof body.guess === 'string' ? body.guess.trim().slice(0, 200) : '';
  if (!guess) throw new Error('Write a title first');
  if (mine.done) throw new Error("You're done for today");
  mine.tries.push(guess);
  mine.won = isTitle(guess, d.title);
  mine.done = mine.won || mine.tries.length >= TRIES;
  d.players[me] = mine;
  if (mine.done) ctx.data.dailyStreaks[me] = afterDay(ctx.data.dailyStreaks[me], d.day, yesterday(), mine.won);
  ctx.save();
  return dailyView(ctx.data, me);
}
