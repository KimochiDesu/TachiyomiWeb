// People on the same server: sharing series with each other, who's online, and chat.
//   GET    /__social/state                   accounts (with online), series shared with me, conversations
//   GET    /__social/events?tab=<id>&visible=1  live updates (server-sent events); while it's open you show as online
//   POST   /__social/visible                 { tab, visible }  the website's tab came on screen or went away
//   POST   /__social/mute                    { with: userId|'everyone', muted }  a conversation that doesn't notify
//   POST   /__social/share                   { to: [userId], items: [series], note }
//   POST   /__social/shares/seen             { ids? }  (none: all)
//   POST   /__social/shares/<id>/react       { reaction: 'like'|'added'|null }  the person it was sent to answers
//   DELETE /__social/shares/<id>
//   GET    /__social/messages?with=<userId|everyone>   { messages, read }  read: when the other person last read it
//   POST   /__social/messages                { to: userId|'everyone', text, image?, replyTo? }  in Everyone, @name mentions
//                                            someone; replyTo: a message of the conversation (copied in as reply)
//                                            poll: ['option', …] (2 to 10) makes it a poll, with text as the question;
//                                            it's kept as poll: { options: [{ text, votes: [userId] }], closed? }
//   GET, POST /__social/daily                 cover of the day (server/games.mjs)
//   POST   /__social/messages/<id>/vote      { with, option: number|null }  one vote each (event 'message-poll')
//   POST   /__social/messages/<id>/close     { with }  ends your own poll (or any, for admins)
//   POST   /__social/messages/<id>/pin       { with, pinned }  anyone in the conversation; pinned messages are kept
//   POST   /__social/messages/<id>/going     { with, going: true|false|null }  answers a planned watch party
//   POST   /__social/plan                    { to: userId|'everyone', series, when, note? }  plans a watch party: a message
//                                            with plan: { series, when, going: { userId: bool } }. Those going are reminded
//                                            ten minutes before and when it starts (event 'plan-remind', push); /state
//                                            has the coming ones as plans: [{ with, message }]
//   POST   /__social/game                    { to: userId|'everyone' }  Guess the cover (server/covergame.mjs): a message
//                                            with game: { image, step, hint?, title?, winner?, done? }. The picture gets
//                                            clearer with every step; the first message with the title wins.
//                                            kind 'character': one of the main characters of a series, by name
//   GET    /__social/badges/<userId>         server/badges.mjs
//   GET    /__social/scores                  covers and characters guessed, best first { scores: [{ id, wins }], characters }
//   POST   /__social/forward                 { with, id, to }  a message sent on to another conversation
//   POST   /__social/status                  { text }  a line about yourself, for everyone (event 'status')
//   PATCH  /__social/messages/<id>           { with, text }  your own message (it's marked as edited)
//   (a change to a message's text, pinned, plan or game: event 'message-changed' { with, id, patch })
//   POST   /__social/groups                  { name, members: [userId] }  a group chat: { group: { id, name, owner, members } }.
//                                            Its id is used like a person's: with, to
//   POST   /__social/groups/<id>             { name?, image?, add?: [userId], remove?: [userId] }  anyone in it adds people
//                                            and leaves; its owner renames it, removes people and sets its picture (event 'groups'). The last
//                                            one leaving deletes it
//   POST   /__social/favorites               { series: [series] }  up to 6 on your profile; given with the badges
//   POST   /__social/announcement            admins: { text }  shown on every page of the website until someone closes it, and
//                                            sent as a notification; empty takes it down (event 'announcement')
//   GET    /__social/announcement            admins: { text, closed, people }
//   POST   /__social/announcement/seen       { id }  closed, on all your devices
//   DELETE /__social/messages/<id>?with=<userId|everyone>   your own message (event 'message-deleted')
//   POST   /__social/messages/<id>/react     { with, emoji }  add or take back a reaction (event 'message-reaction')
//   POST   /__social/images                  a picture (PNG, JPEG, WebP or GIF) to send: { id }; then send it in a message
//   GET    /__social/images/<id>             a picture of a conversation you're in (or a custom emoji)
//   GET    /__social/emojis                  the server's own emojis { emojis: [{ name, image }] } (also in /state)
//   POST   /__social/emojis                  admins: { name, image } (an uploaded picture) a new :name:
//   DELETE /__social/emojis/<name>           admins
//   POST   /__social/typing                  { to: userId|'everyone' }  (event 'typing' to them, for a few seconds)
//   POST   /__social/report                  { user, message? | comment? + commentKey?, reason }  to the server's admins
//   GET    /__social/reports                 admins: the reports
//   POST   /__social/reports/<id>            admins: { action: 'dismiss'|'resolve'|'delete-message' }
//   POST   /__social/extension-requests      { kind, pkg, name, lang, version?, iconUrl?, repoUrl, note? }  ask the admins
//                                            to install an extension (only they may); asking again for one that's open
//                                            adds you to that request
//   GET    /__social/extension-requests      admins: all of them; others: their own
//   POST   /__social/extension-requests/<id> admins: { action: 'installed'|'dismiss' }; others: { action: 'withdraw' }
//                                            (takes them off it). The people who asked hear when it's installed.
//   GET    /__social/comments?kind=manga|anime&title=<title>   a series' comments { key, comments }: one thread per series
//                                            title, so everyone reading it (from any source) sees the same comments
//   POST   /__social/comments                { kind, title, series, text, parent?, spoiler? }  parent: a comment's id (a reply);
//                                            @name mentions someone. Replies and mentions notify (event 'comment')
//   PATCH  /__social/comments/<id>           { key, text, spoiler? }  your own (event 'comment')
//   DELETE /__social/comments/<id>?key=<key> your own, or any for admins (event 'comment-deleted')
//   POST   /__social/comments/<id>/react     { key, emoji }  (event 'comment-reaction')
//   GET    /__social/comments/feed           the newest 100 comments on any series { comments: [{ key, title, kind,
//                                            thumbnailUrl, link, comment }] }
//   POST   /__social/party                   { to: [userId], series, episode: { url, name, number }, state?, note? }  a watch party
//   GET    /__social/party/<id>
//   POST   /__social/party/<id>/join | leave
//   POST   /__social/party/<id>/remind       { minutes }  an invited person: tell me again later (event 'party-remind', push)
//   POST   /__social/party/<id>/state        { playing, position, episode? }  play, pause, seek or a new episode
//   POST   /__social/party/<id>/chat         { text }  a message to the party (event 'party-chat'; not kept)
// Watch parties live in memory only: the people in one see each other's play, pause and seek (events 'party',
// 'party-state', 'party-invite', 'party-end').
// Notifications: a share, a chat message or a watch party invite also reaches the person's devices as a web push
// (the subscriptions of server/updater.mjs), unless one of their website tabs is on screen (it shows a toast there) or
// the conversation is muted. A burst from one conversation (or of shares from one person) makes one notification a
// minute at most: the next one says how many are waiting ("3 new messages"). Mutes are kept per account, as the
// other person's id or 'everyone', and given in /state, so the website and the app share them.
// Accounts are referred to by their id, which stays the same when an account is renamed.
// Kept in <SYNC_DATA>/social.json. Needs accounts: without them there's nobody to share with.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { giveBooks, sharedBooks } from './books.mjs';
import { listCircles, listUsers, MAIN_CIRCLE, sees, UserError } from './users.mjs';
import { onNotification, pushToAccount } from './updater.mjs';
import { badgesOf } from './badges.mjs';
import { hintOf, isName, isTitle, pickCharacter, pickCover } from './covergame.mjs';
import { handleDaily } from './games.mjs';
import { imageType, isAnimated, readBody } from './account.mjs';

// an extension's side of Browse
const browseName = (kind) => (kind === 'anime' ? 'Browse → Anime' : kind === 'novel' ? 'Browse → Novels' : 'Browse');
const kindQuery = (kind) => (kind === 'manga' ? '' : `?kind=${kind}`);
const FILE = () => resolve(process.env.SYNC_DATA ?? 'data/sync', 'social.json');
/** pictures sent in chat, and the server's own emojis */
const IMAGES = () => resolve(process.env.SYNC_DATA ?? 'data/sync', 'social-images');
const MAX_IMAGE = 4 * 1024 * 1024; // the website and the app make big ones smaller first
const MAX_ANIMATED = 10 * 1024 * 1024;
const MAX_EMOJI = 512 * 1024;
const IMAGES_PER_10_MIN = 40;
const MAX_EMOJIS = 300;
const MAX_REACTIONS = 20; // different emojis on one message
const EMOJI_NAME = /^[a-z0-9_]{2,32}$/;
const MAX_TEXT = 2000;
const MAX_OPTIONS = 10; // of a poll
const MAX_OPTION = 100;
const MAX_PINS = 50; // per conversation
const REMIND_MS = 10 * 60_000;
const PLAN_SHOWN_MS = 3 * 3600e3; // a planned party stays listed this long after its time
const GAME_STEP_MS = Number(process.env.GAME_STEP_MS ?? 25_000);
const GAME_STEPS = 4;
const MAX_NOTE = 500;
const MAX_GROUPS = 50; // per person
const MAX_GROUP_NAME = 60;
const MAX_FAVORITES = 6;
const MAX_ANNOUNCEMENT = 500;
const MAX_STATUS = 80;
const MAX_ITEMS = 50;
const KEEP_SHARES = 300; // per person
const KEEP_MESSAGES = 500; // per conversation
const KEEP_REPORTS = 500;
const KEEP_EXTENSION_REQUESTS = 300;
const MAX_REASON = 500;
const MAX_PERSON_NOTE = 2000;
const REACTIONS = ['like', 'added'];
const KEEP_COMMENTS = 3000; // per series
const COMMENTS_PER_MINUTE = 10;
const MESSAGES_PER_MINUTE = 30;
const EVERYONE = 'everyone';

let data;
let saveTimer;
/** userId -> open event streams */
const streams = new Map();
/** userId -> last time seen on the site */
const lastSeen = new Map();
const sent = new Map(); // userId -> recent message times
/** id -> watch party { id, host, members: Set, invited: Set, series, episode, state: { playing, position, at, by } } */
const parties = new Map();
const PARTY_IDLE = 6 * 3600e3;
const AWAY_MS = Number(process.env.AWAY_MS) || 8000;
/** userId -> (website tab id -> on screen) */
const tabs = new Map();
const PUSH_GAP = 60_000;
/** `${to}|${topic}` -> { last, waiting, timer, make, still } */
const pushes = new Map();
/** `${from}|${to}` -> when they last said they're typing */
const typingAt = new Map();
const nowMs = () => Date.now();

function load() {
  if (data) return data;
  try {
    data = JSON.parse(readFileSync(FILE(), 'utf8'));
  } catch (e) {
    // damaged: kept beside the new one, which would otherwise be written over it
    if (e.code !== 'ENOENT') renameSync(FILE(), `${FILE()}.broken-${Date.now()}`);
    data = {};
  }
  data.shares ??= [];
  data.messages ??= {};
  data.reads ??= {};
  data.lastSeen ??= {};
  data.mutes ??= {};
  /** series comments: thread key (kind:normalized title) -> [{ id, from, text, at, parent?, spoiler?, edited?, deleted?, mentions?, reactions? }] */
  data.comments ??= {};
  /** thread key -> { title, kind, series } (the series as last commented on, to open it from a notification) */
  data.commentThreads ??= {};
  /** personal notes about other people, seen only by whoever wrote them: { userId: { otherId: text } } */
  data.notes ??= {};
  data.reports ??= [];
  /** [{ id, kind, pkg, name, lang, version, iconUrl, repoUrl, by: [userId], notes: { userId: text }, at, status, done?, doneBy? }] */
  data.extensionRequests ??= [];
  /** id -> { owner, type, at, size, used: conversation key | 'emoji' | null (sent nowhere yet) } */
  data.images ??= {};
  /** the server's own emojis: [{ name, image, by, at }] */
  data.emojis ??= [];
  /** covers guessed: userId -> how many */
  data.wins ??= {};
  /** characters guessed, the same way */
  data.characterWins ??= {};
  /** group chats: id ("g-…", also the key of its messages) -> { id, name, owner, members: [userId], at } */
  data.groups ??= {};
  /** on people's profiles: userId -> [series] */
  data.favorites ??= {};
  /** a line about themselves, on their profile and in the chat list: userId -> text */
  data.statuses ??= {};
  /** "Open on your phone": userId -> { series, at }, until a phone took it */
  data.opens ??= {};
  /** { id, text, by, at, seen: [userId] } */
  data.announcement ??= null;
  /** server/games.mjs: today's cover, the ones before it, and streaks */
  data.daily ??= null;
  data.dailyPast ??= [];
  data.dailyStreaks ??= {};
  /** the answers of the games still running: message id -> title, or { title, from } for a character */
  data.games ??= {};
  // a game cut off by a restart: over
  for (const m of Object.values(data.messages).flat()) if (m.game && !m.game.done) Object.assign(m.game, { done: true, ...answerOf(m.id) });
  data.games = {};
  for (const [id, t] of Object.entries(data.lastSeen)) lastSeen.set(id, t);
  return data;
}

function writeNow() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const file = FILE();
  if (!existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true });
  data.lastSeen = Object.fromEntries(lastSeen);
  writeFileSync(`${file}.tmp`, JSON.stringify(data));
  renameSync(`${file}.tmp`, file);
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeNow, 500);
}
// the last half second before a restart
process.once('exit', () => saveTimer && writeNow());

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readJson(req) {
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return Promise.reject(new Error('Send JSON'));
  return new Promise((ok, fail) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 256 * 1024) {
        fail(new Error('Too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        ok(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        fail(new Error('Invalid JSON'));
      }
    });
    req.on('error', fail);
  });
}

const accounts = () => listUsers();
/** the accounts `me` may know of: their group's and the admins (server/users.mjs) */
const visible = (me) => accounts().filter((u) => sees(me, u.id));
/** whether these accounts, admins aside, are all from one group: people of two never end up in one place */
const oneCircle = (ids) => new Set(accounts().filter((u) => ids.includes(u.id) && !u.admin).map((u) => u.circle)).size < 2;
const MIXED = 'These people are in different groups on this server, so they can’t be in one place';

/** After people changed groups (or became admins): out of shared watch parties, and every open page loads its people again. */
export function circlesChanged(ids) {
  if (!ids.length) return;
  for (const p of [...parties.values()]) {
    for (const id of ids) {
      p.invited.delete(id);
      if (p.members.has(id)) leaveParty(p, id);
    }
  }
  // a closed event stream reconnects by itself, and that's when pages catch up
  for (const mine of streams.values()) {
    for (const res of mine) res.end();
    mine.clear();
  }
}

/** A deleted group's Everyone chat goes with it. */
export function forgetCircle(id) {
  load();
  const key = everyKey(id);
  for (const m of data.messages[key] ?? []) dropMessageFiles(m);
  delete data.messages[key];
  for (const r of Object.values(data.reads)) delete r[key];
  save();
}

// ---- pictures, reactions, emojis ----

const imageFile = (id) => join(IMAGES(), id);
const uploads = new Map(); // userId -> recent upload times

/** Keeps a picture the server chose itself; its id. */
function keepImage({ body, type }, owner, used) {
  const id = randomUUID().replaceAll('-', '');
  mkdirSync(IMAGES(), { recursive: true });
  writeFileSync(imageFile(id), body);
  data.images[id] = { owner, type, at: Date.now(), size: body.length, used };
  return id;
}

function dropImage(id) {
  if (!id || !data.images[id]) return;
  delete data.images[id];
  rmSync(imageFile(id), { force: true });
}

/** uploads never sent (closed before sending), after an hour */
function sweepImages() {
  const old = Date.now() - 3600e3;
  for (const [id, i] of Object.entries(data.images)) if (!i.used && i.at < old) dropImage(id);
}

/** who may see a picture: the people of its conversation (everyone for Everyone and emojis), or who uploaded it */
function canSee(me, i) {
  if (i.owner === me || i.used === 'emoji' || i === data.images[data.daily?.image]) return true;
  return !!i.used && inConv(i.used, me);
}

/** a reaction: one emoji (a few code points: skin tones, flags, families) or one of the server's :name: */
function cleanEmoji(e) {
  if (typeof e !== 'string') return null;
  const custom = /^:([a-z0-9_]{2,32}):$/.exec(e);
  if (custom) return data.emojis.some((x) => x.name === custom[1]) ? e : null;
  if (e.length > 32 || /[\p{L}\p{N}\s<>&]/u.test(e.replace(/[#*0-9]\uFE0F?\u20E3/gu, ''))) return null;
  return /\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\uFE0F?\u20E3/u.test(e) ? e : null;
}

/** the people a conversation's events go to, with what they call it */
function convPeople(key) {
  return peopleOf(key).map((id) => [id, otherOf(key, id)]);
}

/** what a message looks like in a list or a notification */
const messageText = (m) => (m.poll ? `Poll: ${m.text}` : m.text || (m.image ? 'Picture' : ''));
/** For notifications and quotes: without the signs of **bold** and the like, and without giving a ||spoiler|| away (src/lib/marks.ts). */
const plainText = (t) => {
  let out = t.replace(/\|\|(?=\S)[\s\S]*?\S\|\|/g, '(spoiler)');
  // one in another
  for (let i = 0; i < 2; i++) out = out.replace(/(\*\*|~~|\*)(?=\S)([\s\S]*?\S)\1/g, '$2');
  return out;
};

/** tells everyone in a conversation what changed about a message (pinned, plan, game) */
function changed(key, msg, ...fields) {
  save();
  const patch = Object.fromEntries(fields.map((f) => [f, msg[f] ?? null]));
  for (const [id, w] of convPeople(key)) emit(id, { type: 'message-changed', with: w, id: msg.id, patch });
}

/** Whether `me` may send another message now. */
function maySend(me) {
  const now = Date.now();
  const recent = (sent.get(me) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= MESSAGES_PER_MINUTE) return false;
  sent.set(me, [...recent, now]);
  return true;
}

/** Puts a message in a conversation and tells the people in it. */
function post(me, to, message) {
  const key = convKey(me, to);
  const list = (data.messages[key] ??= []);
  list.push(message);
  // the oldest go, but not pinned ones and planned parties still to come
  for (let i = 0; list.length > KEEP_MESSAGES && i < list.length - 1; ) {
    if (list[i].pinned || list[i].plan?.when > Date.now()) i++;
    else dropMessageFiles(list.splice(i, 1)[0]);
  }
  (data.reads[me] ??= {})[key] = message.at;
  save();
  const mentions = message.mentions ?? [];
  for (const [id, w] of convPeople(key)) {
    emit(id, { type: 'message', with: w, message });
    if (id === me) continue;
    // someone mentioned is told so (muted or not), instead of the usual "new message"
    if (mentions.includes(id)) notifyMention(id, key, message);
    else notifyMessage(id, w, key, message);
  }
}
function dropMessageFiles(m) {
  dropImage(m.image);
  dropImage(m.game?.image);
}

// ---- planned watch parties ----

/** the coming plans in someone's conversations (and those that just started), soonest first */
const plansOf = (me) =>
  Object.entries(data.messages)
    .filter(([key]) => inConv(key, me))
    .flatMap(([key, list]) => list.filter((m) => m.plan && m.plan.when > Date.now() - PLAN_SHOWN_MS).map((message) => ({ with: otherOf(key, me), message })))
    .sort((a, b) => a.message.plan.when - b.message.plan.when);

function remindPlans() {
  const now = Date.now();
  for (const [key, list] of Object.entries(data.messages)) {
    for (const m of list) {
      const left = m.plan ? m.plan.when - now : Infinity;
      // told: 1 the ten minutes, 2 the start
      const stage = left <= 0 ? 2 : left <= REMIND_MS ? 1 : 0;
      if (stage <= (m.plan?.told ?? 0)) continue;
      m.plan.told = stage;
      save();
      if (left < -30 * 60_000) continue; // the server was off
      for (const [id, going] of Object.entries(m.plan.going)) {
        if (!going || !inConv(key, id)) continue;
        const w = otherOf(key, id);
        emit(id, { type: 'plan-remind', with: w, message: m, started: stage === 2 });
        deliver(id, {
          title: stage === 2 ? 'Time to watch together' : `Watching together in ${Math.max(1, Math.round(left / 60_000))} min`,
          body: m.plan.series.title,
          url: `/social?tab=chat&with=${encodeURIComponent(w)}`,
          tag: `plan-${m.id}`,
        });
      }
    }
  }
}

/** Reminders of planned watch parties; called when the server starts. */
export function startSocial() {
  load();
  setInterval(remindPlans, Number(process.env.PLAN_TICK_MS ?? 15_000)).unref();
}

// ---- guess the cover ----
const starting = new Set(); // conversations where a cover is being fetched
const runningGame = (key) => (data.messages[key] ?? []).findLast((m) => m.game && !m.game.done);

function answerOf(id) {
  const a = data.games[id];
  return typeof a === 'string' ? { title: a } : { ...a };
}

function endGame(key, msg, winner) {
  Object.assign(msg.game, { done: true, ...answerOf(msg.id), ...(winner && { winner }) });
  delete msg.game.hint;
  delete data.games[msg.id];
  const wins = msg.game.kind === 'character' ? data.characterWins : data.wins;
  if (winner) wins[winner] = (wins[winner] ?? 0) + 1;
  changed(key, msg, 'game');
}

function nextStep(key, id) {
  const msg = data.messages[key]?.find((m) => m.id === id);
  if (!msg || msg.game.done) return void delete data.games[id];
  if (msg.game.step + 1 >= GAME_STEPS) return endGame(key, msg);
  msg.game.step++;
  // the first letters for the second half, and which series a character is from
  if (msg.game.step >= GAME_STEPS / 2) {
    const { title, from } = answerOf(id);
    Object.assign(msg.game, { hint: hintOf(title), ...(from && { from }) });
  }
  changed(key, msg, 'game');
  setTimeout(nextStep, GAME_STEP_MS, key, id).unref();
}

const emojiView = () => data.emojis.map((e) => ({ name: e.name, image: e.image }));
const online = (id) => (streams.get(id)?.size ?? 0) > 0;
/** where they are online: 'web', 'app' or both */
const onlineOn = (id) => ['web', 'app'].filter((k) => [...(streams.get(id) ?? [])].some((res) => res.from === k));
/** userId -> what the others were last told of it */
const toldOn = new Map();
function tellPresence(id) {
  const on = onlineOn(id);
  if ((toldOn.get(id) ?? '') === `${on}`) return;
  toldOn.set(id, `${on}`);
  emitAbout(id, { type: 'presence', id, online: on.length > 0, on, lastSeen: lastSeen.get(id) });
}

function person(u) {
  return { id: u.id, name: u.name, displayName: u.displayName || '', avatar: u.avatar || 0, online: online(u.id), on: onlineOn(u.id), lastSeen: lastSeen.get(u.id) ?? 0, status: data.statuses[u.id] ?? '' };
}

export function emit(userId, event) {
  for (const res of streams.get(userId) ?? []) res.write(`data: ${JSON.stringify(event)}\n\n`);
}

// notifications reach the account's open pages too (the Windows app shows them: no web push in its web view)
onNotification((name, notification) => {
  const u = accounts().find((x) => x.name === name);
  if (u) emit(u.id, { type: 'notify', notification });
});

function emitAll(event) {
  for (const id of streams.keys()) emit(id, event);
}
/** tells whoever may know of `who` */
function emitAbout(who, event) {
  for (const id of streams.keys()) if (sees(id, who)) emit(id, event);
}

/** Whether an account has a tab open now, and when it last used the site (for the admin page). */
export function presence(id) {
  return { online: online(id), on: onlineOn(id), lastSeen: lastSeen.get(id) ?? 0 };
}

/** Remember that this account is using the site (any signed-in request). */
export function touchSocial(user) {
  if (user?.id) lastSeen.set(user.id, Date.now());
}

const looking = (id) => [...(tabs.get(id)?.values() ?? [])].some(Boolean);
const isMuted = (me, other) => (data.mutes[me] ?? []).includes(other);
const nameOf = (id) => {
  const u = accounts().find((x) => x.id === id);
  return u ? u.displayName || u.name : 'Someone';
};

/** Sends unless one of their website tabs is on screen; whether it went out. */
function deliver(to, message) {
  if (looking(to)) return false;
  const u = accounts().find((x) => x.id === to);
  if (!u) return false;
  pushToAccount(u.name, { ...message, renotify: true }).catch((e) => console.warn('push:', e.message));
  return true;
}

/**
 * A notification for `to` about `topic`: the first one goes out now; more within a minute wait, then go out as one
 * (made by `make` at that time, when `still` says it's still worth it: not read or muted in the meantime).
 */
function notify(to, topic, make, still = () => true) {
  const key = `${to}|${topic}`;
  const now = Date.now();
  const p = pushes.get(key);
  if (!p || now - p.last >= PUSH_GAP) {
    if (pushes.size > 2000) for (const [k, v] of pushes) if (!v.timer && now - v.last >= PUSH_GAP) pushes.delete(k);
    // what wasn't sent (seen on screen) doesn't hold the next one back
    if (still() && deliver(to, make())) pushes.set(key, { last: now, waiting: false, timer: null });
    else pushes.delete(key);
    return;
  }
  Object.assign(p, { waiting: true, make, still });
  p.timer ??= setTimeout(() => {
    p.timer = null;
    p.last = Date.now();
    if (p.waiting && p.still()) deliver(to, p.make());
    p.waiting = false;
  }, p.last + PUSH_GAP - now).unref();
}

/** An extension request as `viewer` sees it: admins see who asked and why, others only that they asked. */
function requestView(r, viewer, admin) {
  const { by, notes, ...rest } = r;
  return admin ? { ...r, asked: by.length } : { ...rest, asked: by.length, mine: by.includes(viewer), note: notes[viewer] ?? '' };
}

/** unread messages of a conversation, for one of its people */
function unreadOf(me, key) {
  const read = data.reads[me]?.[key] ?? 0;
  return (data.messages[key] ?? []).filter((m) => m.at > read && m.from !== me).length;
}

function notifyMessage(to, other, key, message) {
  if (isMuted(to, other)) return;
  const shared = isShared(key);
  notify(
    to,
    `m:${key}`,
    () => {
      const n = unreadOf(to, key);
      const last = (data.messages[key] ?? []).filter((m) => m.from !== to).at(-1) ?? message;
      return {
        title: shared ? (n > 1 ? titleOf(key, to) : `${nameOf(last.from)} · ${titleOf(key, to)}`) : nameOf(other),
        body: n > 1 ? `${n} new messages` : plainText(messageText(last)).slice(0, 200),
        url: `/social?tab=chat&with=${encodeURIComponent(other)}`,
        tag: `chat-${other}`,
      };
    },
    () => !isMuted(to, other) && unreadOf(to, key) > 0,
  );
}

/**
 * The accounts a message in Everyone or a group mentions: @name, by sign-in name (the one in the address, a–z 0–9 - _).
 * They're told even with it muted.
 */
function mentionsIn(text, me, among) {
  const names = new Set([...text.matchAll(/(?:^|[^\w@])@([a-z0-9][a-z0-9_-]{0,31})(?![\w-])/gi)].map((x) => x[1].toLowerCase()));
  if (!names.size) return [];
  return visible(me).filter((u) => names.has(u.name) && u.id !== me && (!among || among.includes(u.id))).map((u) => u.id).slice(0, 20);
}

/** unread messages of a conversation that mention `me` */
const unreadMentions = (me, key) => {
  const read = data.reads[me]?.[key] ?? 0;
  return (data.messages[key] ?? []).filter((m) => m.at > read && m.mentions?.includes(me)).length;
};

function notifyMention(to, key, message) {
  notify(
    to,
    `mention:${key}`,
    () => {
      const n = unreadMentions(to, key);
      const last = (data.messages[key] ?? []).filter((m) => m.mentions?.includes(to)).at(-1) ?? message;
      return {
        title: n > 1 ? `${n} mentions in ${titleOf(key, to)}` : `${nameOf(last.from)} mentioned you`,
        body: plainText(messageText(last)).slice(0, 200),
        url: `/social?tab=chat&with=${encodeURIComponent(otherOf(key, to))}`,
        tag: otherOf(key, to) === EVERYONE ? 'mention' : `mention-${key}`,
      };
    },
    () => unreadMentions(to, key) > 0,
  );
}

function notifyShares(to, from) {
  const unseen = () => data.shares.filter((s) => s.to === to && s.from === from && !s.seen);
  notify(
    to,
    `s:${from}`,
    () => {
      const list = unseen();
      const one = list.length === 1 ? list[0] : null;
      return {
        title: `${nameOf(from)} ${one?.series.kind === 'book' ? 'shared a book with you' : `recommended${one ? '' : ` ${list.length} series`}`}`,
        body: one ? `${one.series.title}${one.note ? ` · “${one.note.slice(0, 120)}”` : ''}` : list.slice(0, 4).map((s) => s.series.title).join(', '),
        url: '/social',
        tag: `share-${from}`,
      };
    },
    () => unseen().length > 0,
  );
}

const circleOf = (id) => accounts().find((u) => u.id === id)?.circle ?? MAIN_CIRCLE;
const isAdmin = (id) => !!accounts().find((u) => u.id === id)?.admin;
/** Each group of people has its own Everyone chat, called "everyone" by its people. Admins are in all of them. */
const everyKey = (circle) => (circle === MAIN_CIRCLE ? EVERYONE : `${EVERYONE}:${circle}`);
const isEveryone = (key) => key === EVERYONE || key.startsWith(`${EVERYONE}:`);
const circleOfKey = (key) => key.slice(EVERYONE.length + 1) || MAIN_CIRCLE;
/** Everyone or a group: more than two people, and called the same by all of them */
const isShared = (key) => isEveryone(key) || !!data.groups[key];
const convKey = (a, b) => (b === EVERYONE ? everyKey(circleOf(a)) : isEveryone(b) ? everyKey(circleOfKey(b)) : isShared(b) ? b : [a, b].sort().join(':'));
/** what a conversation is called by one of its people: the other person's id, or its own (Everyone, a group) */
const otherOf = (key, me) => {
  if (isEveryone(key)) return circleOfKey(key) === circleOf(me) ? EVERYONE : `${EVERYONE}:${circleOfKey(key)}`;
  return isShared(key) ? key : key.split(':').find((x) => x !== me) ?? me;
};
/** who's in a group chat now: whoever changed groups since is out of it, until they're moved back */
const membersOf = (g) => g.members.filter((x) => isAdmin(x) || circleOf(x) === (g.circle ?? MAIN_CIRCLE));
const peopleOf = (key) => {
  if (isEveryone(key)) return accounts().filter((u) => u.admin || u.circle === circleOfKey(key)).map((u) => u.id);
  if (data.groups[key]) return membersOf(data.groups[key]);
  const two = key.split(':');
  return sees(...two) ? two : [];
};
const inConv = (key, me) => (!isEveryone(key) || listCircles().some((c) => c.id === circleOfKey(key))) && peopleOf(key).includes(me);
const everyoneName = (circle) => `Everyone · ${listCircles().find((c) => c.id === circle)?.name ?? ''}`;
const titleOf = (key, me) => (isEveryone(key) ? (otherOf(key, me) === EVERYONE ? 'Everyone' : everyoneName(circleOfKey(key))) : data.groups[key]?.name ?? '');
/** who `me` writes to by this id: Everyone, a group they're in or an account; null when there's none */
const target = (me, id) => {
  if (typeof id !== 'string') return null;
  if (id === EVERYONE || ((isEveryone(id) || data.groups[id]) && inConv(convKey(me, id), me))) return id;
  return visible(me).find((u) => u.id === id)?.id ?? null;
};

// ---- group chats ----
/** whoever runs it, or the first one in it while they aren't */
const ownerOf = (g) => (membersOf(g).includes(g.owner) ? g.owner : membersOf(g)[0]);
const groupView = (g) => ({ id: g.id, name: g.name, owner: ownerOf(g), members: membersOf(g), image: g.image });
const groupsOf = (me) => Object.values(data.groups).filter((g) => inConv(g.id, me)).map(groupView);
/** For admins: the other groups' Everyone chats, which pages (and older apps) show like a group chat. */
const otherEveryones = (me) =>
  (isAdmin(me) ? listCircles() : [])
    .filter((c) => c.id !== circleOf(me))
    .map((c) => ({ id: `${EVERYONE}:${c.id}`, name: everyoneName(c.id), owner: '', members: peopleOf(everyKey(c.id)), everyone: true }));
const allGroupsOf = (me) => [...groupsOf(me), ...otherEveryones(me)];
const tellGroups = (ids) => {
  save();
  for (const id of new Set(ids)) emit(id, { type: 'groups', groups: allGroupsOf(id) });
};
const cleanName = (n) => (typeof n === 'string' ? n.trim().replace(/\s+/g, ' ').slice(0, MAX_GROUP_NAME) : '');

function handleGroups(res, me, id, b) {
  const known = new Set(visible(me).map((u) => u.id));
  const exists = new Set(accounts().map((u) => u.id));
  const people = (list) => [...new Set(Array.isArray(list) ? list : [])].filter((x) => known.has(x));
  const full = (who) => who.find((x) => groupsOf(x).length >= MAX_GROUPS);
  if (!id) {
    const name = cleanName(b.name);
    const members = [...new Set([me, ...people(b.members)])];
    if (!name) return send(res, 400, { error: 'Give the group a name' });
    if (members.length < 2) return send(res, 400, { error: 'Choose who to add' });
    if (!oneCircle(members)) return send(res, 400, { error: MIXED });
    if (full(members)) return send(res, 400, { error: `${nameOf(full(members))} is in too many groups` });
    const g = { id: `g-${randomUUID()}`, name, owner: me, members, circle: circleOf(members.find((x) => !isAdmin(x)) ?? me), at: nowMs() };
    data.groups[g.id] = g;
    tellGroups(members);
    for (const x of members) if (x !== me) notify(x, `group:${g.id}`, () => ({ title: `${nameOf(me)} added you to a group`, body: g.name, url: `/social?tab=chat&with=${encodeURIComponent(g.id)}`, tag: `group-${g.id}` }));
    return send(res, 200, { group: groupView(g) });
  }
  if (isEveryone(id)) return send(res, 400, { error: 'This is the chat of everyone in that group. Groups are managed on the Admin page.' });
  const g = data.groups[id];
  if (!g || !inConv(id, me)) return send(res, 404, { error: 'No such group' });
  const owner = ownerOf(g);
  const remove = people(b.remove).filter((x) => g.members.includes(x));
  const add = people(b.add).filter((x) => !g.members.includes(x));
  const name = b.name === undefined ? g.name : cleanName(b.name);
  if (!name) return send(res, 400, { error: 'Give the group a name' });
  if (owner !== me && (name !== g.name || remove.some((x) => x !== me))) return send(res, 403, { error: `Only ${nameOf(owner)}, who runs this group, can do that` });
  // only admins in it so far: it becomes a chat of the first others' group
  const circle = g.members.every((x) => isAdmin(x) || !exists.has(x)) ? circleOf(add.find((x) => !isAdmin(x)) ?? me) : g.circle ?? MAIN_CIRCLE;
  if (add.some((x) => !isAdmin(x) && circleOf(x) !== circle)) return send(res, 400, { error: MIXED });
  if (full(add)) return send(res, 400, { error: `${nameOf(full(add))} is in too many groups` });
  // a picture: one you uploaded and haven't sent; null takes it away
  if (b.image !== undefined) {
    if (owner !== me) return send(res, 403, { error: `Only ${nameOf(owner)}, who runs this group, can do that` });
    const i = typeof b.image === 'string' ? data.images[b.image] : null;
    if (b.image !== null && (!i || i.owner !== me || i.used)) return send(res, 400, { error: 'Add the picture again' });
    dropImage(g.image);
    if (i) {
      i.used = id;
      g.image = b.image;
    } else delete g.image;
  }
  const before = g.members;
  g.name = name;
  g.circle = circle;
  g.members = [...before.filter((x) => !remove.includes(x)), ...add];
  // whoever has been in it longest runs it next
  if (!g.members.includes(g.owner)) g.owner = g.members.find((x) => exists.has(x)) ?? g.members[0];
  if (!g.members.some((x) => exists.has(x))) {
    for (const m of data.messages[id] ?? []) dropMessageFiles(m);
    dropImage(g.image);
    delete data.messages[id];
    delete data.groups[id];
    for (const r of Object.values(data.reads)) delete r[id];
    for (const [who, list] of Object.entries(data.mutes)) data.mutes[who] = list.filter((x) => x !== id);
  }
  tellGroups([...before, ...add]);
  for (const x of add) notify(x, `group:${id}`, () => ({ title: `${nameOf(me)} added you to a group`, body: g.name, url: `/social?tab=chat&with=${encodeURIComponent(id)}`, tag: `group-${id}` }));
  return send(res, 200, { group: data.groups[id] ? groupView(g) : null });
}

const announcementFor = (me) => (data.announcement && !data.announcement.seen.includes(me) ? { id: data.announcement.id, text: data.announcement.text, by: data.announcement.by, at: data.announcement.at } : null);

function cleanSeries(s) {
  const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : undefined);
  const sourceId = str(s?.sourceId, 40);
  const url = str(s?.url, 2000);
  const title = str(s?.title, 300);
  if (!sourceId || !/^-?\d+$/.test(sourceId) || !url || !title) return null;
  return {
    sourceId,
    url,
    title,
    thumbnailUrl: str(s.thumbnailUrl, 4000),
    author: str(s.author, 300),
    sourceName: str(s.sourceName, 100),
    kind: s.kind === 'anime' ? 'anime' : 'manga',
  };
}

/** One comment thread per series: its kind and its title, folded (case, accents, punctuation). */
function threadKey(kind, title) {
  if (typeof title !== 'string' || !title.trim() || title.length > 300) return null;
  const folded = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return folded ? `${kind === 'anime' ? 'anime' : 'manga'}:${folded}` : null;
}

/** where a notification about a thread opens it: the series page (added to the library of whoever opens it if needed) */
function threadLink(key) {
  const t = data.commentThreads[key];
  const s = t?.series;
  if (!s) return '/social';
  const q = new URLSearchParams({ kind: s.kind ?? 'manga', source: s.sourceId, url: s.url, title: s.title });
  if (s.thumbnailUrl) q.set('thumb', s.thumbnailUrl);
  return `/series/open?${q}#comments`;
}

/** Whether `me` sees a comment: written by someone they may know of, and not a reply to one they don't see. */
function seesComment(me, list, c) {
  const parent = c.parent && list.find((x) => x.id === c.parent);
  return sees(me, c.from) && (!parent || sees(me, parent.from));
}
const reactionsFor = (me, c) =>
  Object.fromEntries(Object.entries(c.reactions ?? {}).map(([e, who]) => [e, who.filter((x) => sees(me, x))]).filter(([, who]) => who.length));
const commentFor = (me, c) => (c.reactions ? { ...c, reactions: reactionsFor(me, c) } : c);
function emitComment(key, c) {
  for (const id of streams.keys()) if (seesComment(id, data.comments[key] ?? [], c)) emit(id, { type: 'comment', key, comment: commentFor(id, c) });
}

const commentSent = new Map(); // userId -> recent comment times

async function handleComments(req, res, me, parts, url, admin) {
  const m = req.method;
  // the newest comments on every series, for Social's Comments tab
  if (parts[1] === 'feed' && m === 'GET') {
    const all = [];
    for (const [key, list] of Object.entries(data.comments)) {
      const t = data.commentThreads[key];
      for (const c of list) if (!c.deleted && seesComment(me, list, c)) all.push({ key, title: t?.title ?? '', kind: t?.kind ?? 'manga', thumbnailUrl: t?.series?.thumbnailUrl ?? null, link: threadLink(key), comment: commentFor(me, c) });
    }
    all.sort((a, b) => b.comment.at - a.comment.at);
    return send(res, 200, { comments: all.slice(0, 100) });
  }
  if (!parts[1] && m === 'GET') {
    const key = threadKey(url.searchParams.get('kind'), url.searchParams.get('title'));
    if (!key) return send(res, 400, { error: 'Which series?' });
    const list = data.comments[key] ?? [];
    return send(res, 200, { key, comments: list.filter((c) => seesComment(me, list, c)).map((c) => commentFor(me, c)) });
  }

  if (!parts[1] && m === 'POST') {
    const b = await readJson(req);
    const key = threadKey(b.kind, b.title);
    if (!key) return send(res, 400, { error: 'Which series?' });
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (!text) return send(res, 400, { error: 'Write something first' });
    if (text.length > MAX_TEXT) return send(res, 400, { error: `Comments are at most ${MAX_TEXT} characters` });
    const list = (data.comments[key] ??= []);
    let parent = null;
    if (b.parent != null) {
      parent = list.find((c) => c.id === b.parent && !c.parent && seesComment(me, list, c));
      if (!parent) return send(res, 404, { error: 'That comment is gone' });
    }
    const now = Date.now();
    const recent = (commentSent.get(me) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= COMMENTS_PER_MINUTE) return send(res, 429, { error: 'Slow down a little' });
    commentSent.set(me, [...recent, now]);
    const series = cleanSeries(b.series);
    data.commentThreads[key] = { title: b.title.trim(), kind: key.split(':')[0], series: series ?? data.commentThreads[key]?.series ?? null };
    const comment = { id: randomUUID(), from: me, text, at: now };
    if (parent) comment.parent = parent.id;
    // about one chapter: covered until someone has read that far (a spoiler to clients that don't know chapters)
    const chapter = parent ? parent.chapter : typeof b.chapter === 'number' && b.chapter >= 0 && b.chapter < 1e5 ? b.chapter : undefined;
    if (chapter !== undefined) comment.chapter = chapter;
    if (b.spoiler || chapter !== undefined) comment.spoiler = true;
    const mentions = mentionsIn(text, me);
    if (mentions.length) comment.mentions = mentions;
    list.push(comment);
    if (list.length > KEEP_COMMENTS) list.splice(0, list.length - KEEP_COMMENTS);
    save();
    emitComment(key, comment);
    const title = data.commentThreads[key].title;
    const told = new Set([me]);
    const tell = (to, what) => {
      if (told.has(to) || !seesComment(to, list, comment)) return;
      told.add(to);
      notify(to, `c:${key}`, () => ({
        title: `${nameOf(me)} ${what}`,
        body: `${title} · ${comment.spoiler ? '(spoiler)' : text.slice(0, 160)}`,
        url: threadLink(key),
        tag: `comments-${key}`,
      }));
    };
    if (parent) tell(parent.from, 'replied to your comment');
    for (const id of mentions) tell(id, 'mentioned you in a comment');
    // the others in a reply thread hear about new replies too
    if (parent) for (const c of list) if (c.parent === parent.id && c.id !== comment.id) tell(c.from, 'replied in a thread you’re in');
    return send(res, 200, { key, comment });
  }

  const raw = m === 'POST' || m === 'PATCH' ? await readJson(req) : {};
  const key = typeof raw.key === 'string' ? raw.key : url.searchParams.get('key');
  const list = data.comments[key] ?? [];
  const c = list.find((x) => x.id === parts[1]);
  if (!c || c.deleted || !seesComment(me, list, c)) return send(res, 404, { error: 'That comment is gone' });

  if (parts.length === 2 && m === 'PATCH') {
    if (c.from !== me) return send(res, 403, { error: 'You can edit only your own comments' });
    const text = typeof raw.text === 'string' ? raw.text.trim() : '';
    if (!text) return send(res, 400, { error: 'Write something first' });
    if (text.length > MAX_TEXT) return send(res, 400, { error: `Comments are at most ${MAX_TEXT} characters` });
    c.text = text;
    c.edited = Date.now();
    if (raw.spoiler !== undefined) {
      if (raw.spoiler || c.chapter !== undefined) c.spoiler = true;
      else delete c.spoiler;
    }
    const mentions = mentionsIn(text, me);
    if (mentions.length) c.mentions = mentions;
    else delete c.mentions;
    save();
    emitComment(key, c);
    return send(res, 200, { comment: commentFor(me, c) });
  }

  if (parts.length === 2 && m === 'DELETE') {
    if (c.from !== me && !admin) return send(res, 403, { error: 'You can delete only your own comments' });
    removeComment(key, c);
    return send(res, 200, { ok: true });
  }

  if (parts[2] === 'react' && m === 'POST') {
    const emoji = cleanEmoji(raw.emoji);
    if (!emoji) return send(res, 400, { error: 'Not an emoji' });
    const r = (c.reactions ??= {});
    const who = r[emoji] ?? [];
    if (who.includes(me)) {
      r[emoji] = who.filter((x) => x !== me);
      if (!r[emoji].length) delete r[emoji];
    } else {
      if (!r[emoji] && Object.keys(r).length >= MAX_REACTIONS) return send(res, 400, { error: `At most ${MAX_REACTIONS} different reactions` });
      r[emoji] = [...who, me];
    }
    if (!Object.keys(r).length) delete c.reactions;
    save();
    for (const id of streams.keys()) if (seesComment(id, list, c)) emit(id, { type: 'comment-reaction', key, id: c.id, reactions: reactionsFor(id, c) });
    return send(res, 200, { reactions: reactionsFor(me, c) });
  }
  return send(res, 404, { error: 'Not found' });
}

/** A comment with replies stays as "deleted" so they keep their place; otherwise it goes. */
function removeComment(key, c) {
  const list = data.comments[key] ?? [];
  const replies = !c.parent && list.some((x) => x.parent === c.id);
  if (replies) {
    Object.assign(c, { text: '', deleted: true });
    delete c.reactions;
    delete c.mentions;
    delete c.spoiler;
    emitComment(key, c);
  } else {
    list.splice(list.indexOf(c), 1);
    // a deleted parent with no replies left goes too
    const parent = c.parent && list.find((x) => x.id === c.parent);
    if (parent?.deleted && !list.some((x) => x.parent === parent.id)) {
      list.splice(list.indexOf(parent), 1);
      emitAll({ type: 'comment-deleted', key, id: parent.id });
    }
    emitAll({ type: 'comment-deleted', key, id: c.id });
  }
  if (!list.length) delete data.comments[key];
  save();
}

function conversations(me) {
  const out = [];
  const reads = data.reads[me] ?? {};
  for (const [key, list] of Object.entries(data.messages)) {
    if (!inConv(key, me)) continue;
    const last = list.at(-1);
    if (!last) continue;
    const read = reads[key] ?? 0;
    const other = otherOf(key, me);
    // read receipts: when the other person last read it (not for everyone or a group)
    const theirRead = isShared(key) ? 0 : (data.reads[other]?.[key] ?? 0);
    const unread = list.filter((m) => m.at > read && m.from !== me);
    // unread messages that mention me (Everyone and groups)
    const mentions = unread.filter((m) => m.mentions?.includes(me)).length;
    out.push({ with: other, last, unread: unread.length, mentions, theirRead });
  }
  return out.sort((a, b) => b.last.at - a.last.at);
}

function cleanEpisode(e) {
  if (typeof e?.url !== 'string' || e.url.length > 2000) return null;
  return { url: e.url, name: typeof e.name === 'string' ? e.name.slice(0, 300) : '', number: Number.isFinite(e.number) ? e.number : -1 };
}

function partyView(p) {
  return { id: p.id, host: p.host, members: [...p.members], invited: [...p.invited], series: p.series, episode: p.episode, state: p.state, note: p.note ?? '' };
}

function emitParty(p, event, except) {
  for (const id of p.members) if (id !== except) emit(id, event);
}

function leaveParty(p, me) {
  p.members.delete(me);
  if (!p.members.size) {
    parties.delete(p.id);
    for (const t of p.reminders?.values() ?? []) clearTimeout(t);
    for (const id of p.invited) emit(id, { type: 'party-end', id: p.id });
  } else {
    if (p.host === me) p.host = [...p.members][0];
    emitParty(p, { type: 'party', party: partyView(p) });
  }
}

function sweepParties() {
  const now = Date.now();
  for (const p of parties.values()) if (now - p.touched > PARTY_IDLE) parties.delete(p.id);
}

async function handleParty(req, res, me, parts) {
  const m = req.method;
  sweepParties();
  if (!parts[1] && m === 'POST') {
    const b = await readJson(req);
    const series = cleanSeries(b.series);
    const episode = cleanEpisode(b.episode);
    if (!series || !episode) return send(res, 400, { error: 'Nothing to watch' });
    const ids = new Set(visible(me).map((u) => u.id));
    const to = [...new Set(Array.isArray(b.to) ? b.to : [])].filter((id) => typeof id === 'string' && ids.has(id) && id !== me);
    if (!to.length) return send(res, 400, { error: 'Choose who to watch with' });
    if (!oneCircle([me, ...to])) return send(res, 400, { error: MIXED });
    if ([...parties.values()].filter((p) => p.host === me).length >= 5) return send(res, 429, { error: 'Too many watch parties' });
    const p = {
      id: randomUUID(),
      host: me,
      members: new Set([me]),
      invited: new Set(to),
      series,
      episode,
      // where the host is now
      state: { playing: !!b.state?.playing, position: Math.max(0, Number(b.state?.position) || 0), at: Date.now(), by: me },
      // a few words with the invite ("starting in 5!")
      note: typeof b.note === 'string' ? b.note.trim().slice(0, 200) : '',
      touched: Date.now(),
    };
    parties.set(p.id, p);
    for (const id of to) {
      emit(id, { type: 'party-invite', party: partyView(p), from: me });
      const ep = episode.name || (episode.number >= 0 ? `Episode ${episode.number}` : '');
      notify(id, `p:${p.id}`, () => ({
        title: `${nameOf(me)} invited you to watch together`,
        body: [series.title, ep].filter(Boolean).join(' · ') + (p.note ? `\n“${p.note}”` : ''),
        url: `/social?party=${encodeURIComponent(p.id)}`,
        tag: `party-${p.id}`,
      }), () => parties.has(p.id) && !p.members.has(id));
    }
    return send(res, 200, { party: partyView(p) });
  }
  const p = parties.get(parts[1]);
  if (!p || !(p.members.has(me) || p.invited.has(me))) return send(res, 404, { error: 'This watch party has ended' });
  p.touched = Date.now();
  if (!parts[2] && m === 'GET') return send(res, 200, { party: partyView(p) });
  if (parts[2] === 'join' && m === 'POST') {
    p.members.add(me);
    emitParty(p, { type: 'party', party: partyView(p) });
    return send(res, 200, { party: partyView(p) });
  }
  if (parts[2] === 'remind' && m === 'POST') {
    if (!p.invited.has(me) || p.members.has(me)) return send(res, 400, { error: "You're already in this watch party" });
    const b = await readJson(req);
    const minutes = Math.min(60, Math.max(1, Math.round(Number(b.minutes) || 10)));
    p.reminders ??= new Map();
    clearTimeout(p.reminders.get(me));
    p.reminders.set(
      me,
      setTimeout(() => {
        p.reminders.delete(me);
        if (!parties.has(p.id) || p.members.has(me)) return;
        emit(me, { type: 'party-remind', party: partyView(p) });
        deliver(me, {
          title: `The watch party is still on`,
          body: `${nameOf(p.host)} · ${p.series.title}${p.members.size ? ` · ${p.members.size} watching` : ''}`,
          url: `/social?party=${encodeURIComponent(p.id)}`,
          tag: `party-${p.id}`,
        });
      }, minutes * 60_000),
    );
    return send(res, 200, { ok: true, minutes });
  }
  if (parts[2] === 'leave' && m === 'POST') {
    leaveParty(p, me);
    return send(res, 200, { ok: true });
  }
  if (parts[2] === 'state' && m === 'POST') {
    if (!p.members.has(me)) return send(res, 403, { error: 'Join the watch party first' });
    const b = await readJson(req);
    const episode = b.episode ? cleanEpisode(b.episode) : null;
    if (episode) p.episode = episode;
    p.state = {
      playing: !!b.playing,
      position: Math.max(0, Number(b.position) || 0),
      at: Date.now(),
      by: me,
    };
    emitParty(p, { type: 'party-state', id: p.id, episode: p.episode, state: p.state }, me);
    return send(res, 200, { ok: true });
  }
  if (parts[2] === 'chat' && m === 'POST') {
    if (!p.members.has(me)) return send(res, 403, { error: 'Join the watch party first' });
    const b = await readJson(req);
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (!text) return send(res, 400, { error: 'Write something first' });
    if (text.length > MAX_TEXT) return send(res, 400, { error: `Messages are at most ${MAX_TEXT} characters` });
    if (!maySend(me)) return send(res, 429, { error: 'Slow down a little' });
    const message = { id: randomUUID(), from: me, text, at: Date.now() };
    emitParty(p, { type: 'party-chat', id: p.id, message });
    return send(res, 200, { message });
  }
  return send(res, 404, { error: 'Not found' });
}

export async function handleSocial(req, res, path) {
  const me = req.user?.id;
  if (!me) return send(res, 404, { error: 'Sharing and chat need accounts on this server' });
  load();
  const url = new URL(req.url, 'http://localhost');
  const parts = path.replace(/^\/__social\/?/, '').split('/').filter(Boolean);
  const m = req.method;
  // "View as" is for looking: nobody hears from an admin who is trying out someone's rights, and what comes in live
  // is for the admin they are (no 'events': 204 also stops the page from asking again)
  if (req.user.viewAs && m !== 'GET') return send(res, 403, { error: `You're viewing as ${req.user.viewAs.name}: go back to admin to do this` });
  if (req.user.viewAs && parts[0] === 'events') return void res.writeHead(204).end();
  try {
    if (parts[0] === 'state' && m === 'GET') {
      return send(res, 200, {
        me,
        people: visible(me).map(person),
        shares: data.shares.filter((s) => s.to === me && sees(me, s.from)).sort((a, b) => b.at - a.at),
        sent: data.shares.filter((s) => s.from === me && sees(me, s.to)).sort((a, b) => b.at - a.at).slice(0, 100),
        conversations: conversations(me),
        groups: allGroupsOf(me),
        announcement: announcementFor(me),
        mutes: data.mutes[me] ?? [],
        notes: data.notes[me] ?? {},
        // admins see the reports (and how many are open)
        admin: !!req.user?.admin,
        openReports: req.user?.admin ? data.reports.filter((r) => r.status === 'open').length : 0,
        openExtensionRequests: req.user?.admin ? data.extensionRequests.filter((r) => r.status === 'open').length : 0,
        emojis: emojiView(),
        plans: plansOf(me),
        // the app tells about it when it's closed
        open: data.opens[me] ?? null,
        // watch parties you're invited to and not in
        invites: (sweepParties(), [...parties.values()].filter((p) => p.invited.has(me) && !p.members.has(me)).map(partyView)),
      });
    }

    if (parts[0] === 'events' && m === 'GET') {
      let mine = streams.get(me);
      if (!mine) streams.set(me, (mine = new Set()));
      if (mine.size >= 20) return send(res, 429, { error: 'Too many open tabs' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
      res.write('retry: 5000\ndata: {"type":"hello"}\n\n');
      // a website tab says who it is and whether it's on screen (the app doesn't: it notifies by itself)
      const tab = url.searchParams.get('tab');
      const tabId = tab && tab.length <= 64 ? tab : null;
      res.from = tab ? 'web' : 'app';
      mine.add(res);
      if (tabId) {
        if (!tabs.has(me)) tabs.set(me, new Map());
        tabs.get(me).set(tabId, url.searchParams.get('visible') === '1');
      }
      lastSeen.set(me, Date.now());
      tellPresence(me);
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
      const close = () => {
        clearInterval(ping);
        mine.delete(res);
        if (tabId) {
          tabs.get(me)?.delete(tabId);
          if (!tabs.get(me)?.size) tabs.delete(me);
        }
        lastSeen.set(me, Date.now());
        save();
        // a reload closes and reopens the stream: wait a moment before telling the others
        setTimeout(() => {
          tellPresence(me);
          if (online(me)) return;
          // gone for good: out of any watch party
          for (const p of [...parties.values()]) if (p.members.has(me)) leaveParty(p, me);
        }, AWAY_MS);
      };
      req.on('close', close);
      res.on('error', close);
      return;
    }

    if (parts[0] === 'visible' && m === 'POST') {
      const b = await readJson(req);
      const t = tabs.get(me);
      if (t && typeof b.tab === 'string' && t.has(b.tab)) t.set(b.tab, !!b.visible);
      return send(res, 200, { ok: true });
    }

    if (parts[0] === 'typing' && m === 'POST') {
      const b = await readJson(req);
      const to = target(me, b.to);
      if (!to || to === me) return send(res, 404, { error: 'No such account' });
      const k = `${me}|${to}`;
      const now = Date.now();
      if (now - (typingAt.get(k) ?? 0) < 2000) return send(res, 200, { ok: true });
      typingAt.set(k, now);
      if (typingAt.size > 5000) typingAt.clear();
      for (const [id, w] of convPeople(convKey(me, to))) if (id !== me) emit(id, { type: 'typing', with: w, from: me });
      return send(res, 200, { ok: true });
    }

    if (parts[0] === 'report' && m === 'POST') {
      const b = await readJson(req);
      const user = visible(me).find((u) => u.id === b.user && u.id !== me);
      if (!user) return send(res, 404, { error: 'No such account' });
      const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, MAX_REASON) : '';
      // a reported message is copied into the report: the admins see it even if it's gone from the chat later
      let message = null;
      if (typeof b.message === 'string') {
        for (const [key, list] of Object.entries(data.messages)) {
          if (!inConv(key, me)) continue;
          const found = list.find((x) => x.id === b.message && x.from === user.id);
          if (found) message = { id: found.id, text: messageText(found), at: found.at, conversation: isEveryone(key) ? EVERYONE : data.groups[key] ? 'group' : 'direct' };
        }
        if (!message) return send(res, 404, { error: 'No such message' });
      } else if (typeof b.comment === 'string' && typeof b.commentKey === 'string') {
        const found = (data.comments[b.commentKey] ?? []).find((x) => x.id === b.comment && x.from === user.id && !x.deleted && seesComment(me, data.comments[b.commentKey], x));
        if (!found) return send(res, 404, { error: 'No such comment' });
        const t = data.commentThreads[b.commentKey];
        message = { id: found.id, text: found.text, at: found.at, conversation: 'comment', commentKey: b.commentKey, series: t?.title ?? '' };
      }
      if (data.reports.filter((r) => r.from === me && nowMs() - r.at < 3600e3).length >= 20) return send(res, 429, { error: 'Too many reports: try again later' });
      const report = { id: randomUUID(), from: me, user: user.id, message, reason, at: nowMs(), status: 'open' };
      data.reports.push(report);
      if (data.reports.length > KEEP_REPORTS) data.reports.splice(0, data.reports.length - KEEP_REPORTS);
      save();
      for (const a of accounts().filter((u) => u.admin && u.id !== me)) {
        emit(a.id, { type: 'report', report });
        notify(a.id, 'reports', () => {
          const open = data.reports.filter((r) => r.status === 'open').length;
          return {
            title: open > 1 ? `${open} reports to look at` : `${nameOf(me)} reported ${nameOf(user.id)}`,
            body: open > 1 ? 'People reported messages or accounts in Social' : message ? `“${message.text.slice(0, 140)}”` : reason || 'An account',
            url: '/more/settings/account',
            tag: 'social-reports',
          };
        }, () => data.reports.some((r) => r.status === 'open'));
      }
      return send(res, 200, { ok: true });
    }

    if (parts[0] === 'extension-requests') {
      const admin = !!req.user?.admin;
      const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
      if (!parts[1] && m === 'GET') {
        const list = data.extensionRequests.filter((r) => admin || r.by.includes(me));
        return send(res, 200, { requests: [...list].sort((a, b2) => (b2.status === 'open') - (a.status === 'open') || b2.at - a.at).map((r) => requestView(r, me, admin)) });
      }
      if (!parts[1] && m === 'POST') {
        if (admin) return send(res, 400, { error: 'Admins install extensions themselves' });
        const b = await readJson(req);
        const pkg = str(b.pkg);
        const repoUrl = str(b.repoUrl, 500);
        if (!/^[\w.-]+$/.test(pkg) || !/^https:\/\//.test(repoUrl)) return send(res, 400, { error: 'Which extension, from which repo?' });
        if (data.extensionRequests.filter((r) => r.by.includes(me) && nowMs() - r.at < 3600e3).length >= 30) return send(res, 429, { error: 'Too many requests: try again later' });
        let r = data.extensionRequests.find((x) => x.status === 'open' && x.pkg === pkg);
        const note = str(b.note, MAX_REASON);
        if (r) {
          if (!r.by.includes(me)) r.by.push(me);
        } else {
          r = {
            id: randomUUID(), kind: ['anime', 'novel'].includes(b.kind) ? b.kind : 'manga', pkg, name: str(b.name) || pkg, lang: str(b.lang, 20), version: str(b.version, 40),
            iconUrl: /^https:\/\//.test(str(b.iconUrl, 500)) ? str(b.iconUrl, 500) : '', repoUrl, by: [me], notes: {}, at: nowMs(), status: 'open',
          };
          data.extensionRequests.push(r);
          if (data.extensionRequests.length > KEEP_EXTENSION_REQUESTS) data.extensionRequests.splice(0, data.extensionRequests.length - KEEP_EXTENSION_REQUESTS);
        }
        if (note) r.notes[me] = note;
        save();
        for (const a of accounts().filter((u) => u.admin)) {
          emit(a.id, { type: 'extension-request', request: requestView(r, a.id, true) });
          notify(a.id, 'extension-requests', () => {
            const open = data.extensionRequests.filter((x) => x.status === 'open');
            return {
              title: open.length > 1 ? `${open.length} extensions requested` : `${nameOf(me)} asks for ${r.name}`,
              body: open.length > 1 ? open.slice(-3).map((x) => x.name).join(', ') : note || `Install it from ${browseName(r.kind)} → Extensions`,
              url: `/browse/tab/extensions${kindQuery(r.kind)}`,
              tag: 'extension-requests',
            };
          }, () => data.extensionRequests.some((x) => x.status === 'open'));
        }
        return send(res, 200, { request: requestView(r, me, false) });
      }
      const r = data.extensionRequests.find((x) => x.id === parts[1]);
      if (!r || m !== 'POST' || (!admin && !r.by.includes(me))) return send(res, 404, { error: 'No such request' });
      const b = await readJson(req);
      if (b.action === 'withdraw' && !admin) {
        r.by = r.by.filter((x) => x !== me);
        delete r.notes[me];
        if (!r.by.length) data.extensionRequests.splice(data.extensionRequests.indexOf(r), 1);
        save();
        return send(res, 200, { ok: true });
      }
      if (!admin) return send(res, 403, { error: 'Only admins install extensions' });
      if (b.action !== 'installed' && b.action !== 'dismiss') return send(res, 400, { error: 'Unknown action' });
      if (r.status === 'open') {
        r.status = b.action === 'installed' ? 'installed' : 'dismissed';
        r.done = nowMs();
        r.doneBy = me;
        save();
        for (const id of r.by) {
          emit(id, { type: 'extension-request', request: requestView(r, id, false) });
          if (r.status === 'installed') {
            notify(id, `extension-installed:${r.id}`, () => ({
              title: `${r.name} is installed`,
              body: `You asked for it: its sources are in ${browseName(r.kind)} now`,
              url: `/browse${kindQuery(r.kind)}`,
              tag: `extension-installed-${r.id}`,
            }));
          }
        }
      }
      return send(res, 200, { request: requestView(r, me, true) });
    }

    if (parts[0] === 'reports') {
      if (!req.user?.admin) return send(res, 403, { error: 'Only admins see reports' });
      if (!parts[1] && m === 'GET') return send(res, 200, { reports: [...data.reports].sort((a, b2) => b2.at - a.at) });
      const r = data.reports.find((x) => x.id === parts[1]);
      if (!r || m !== 'POST') return send(res, 404, { error: 'No such report' });
      const b = await readJson(req);
      if (b.action === 'delete-message' && r.message?.conversation === 'comment') {
        const c = (data.comments[r.message.commentKey] ?? []).find((x) => x.id === r.message.id);
        if (c && !c.deleted) removeComment(r.message.commentKey, c);
        r.status = 'resolved';
      } else if (b.action === 'delete-message' && r.message) {
        for (const [key, list] of Object.entries(data.messages)) {
          const i = list.findIndex((x) => x.id === r.message.id);
          if (i < 0) continue;
          dropImage(list.splice(i, 1)[0].image);
          for (const [id, w] of convPeople(key)) emit(id, { type: 'message-deleted', with: w, id: r.message.id });
        }
        r.status = 'resolved';
      } else if (b.action === 'resolve' || b.action === 'dismiss') {
        r.status = b.action === 'resolve' ? 'resolved' : 'dismissed';
      } else return send(res, 400, { error: 'Unknown action' });
      r.by = me;
      r.done = nowMs();
      save();
      return send(res, 200, { report: r });
    }

    if (parts[0] === 'mute' && m === 'POST') {
      const b = await readJson(req);
      const other = target(me, b.with);
      if (!other || other === me) return send(res, 404, { error: 'No such account' });
      const list = (data.mutes[me] ?? []).filter((x) => x !== other);
      if (b.muted) list.push(other);
      if (list.length) data.mutes[me] = list;
      else delete data.mutes[me];
      save();
      emit(me, { type: 'mutes', mutes: list });
      return send(res, 200, { mutes: list });
    }

    if (parts[0] === 'note' && m === 'POST') {
      const b = await readJson(req);
      const other = visible(me).find((u) => u.id === b.user && u.id !== me)?.id;
      if (!other) return send(res, 404, { error: 'No such account' });
      const text = typeof b.text === 'string' ? b.text.trim().slice(0, MAX_PERSON_NOTE) : '';
      const notes = { ...(data.notes[me] ?? {}) };
      if (text) notes[other] = text;
      else delete notes[other];
      if (Object.keys(notes).length) data.notes[me] = notes;
      else delete data.notes[me];
      save();
      // your other tabs and devices
      emit(me, { type: 'notes', notes });
      return send(res, 200, { notes });
    }

    if (parts[0] === 'party') return await handleParty(req, res, me, parts);

    if (parts[0] === 'comments') return await handleComments(req, res, me, parts, url, !!req.user?.admin);

    if (parts[0] === 'share' && m === 'POST') {
      const b = await readJson(req);
      const ids = new Set(visible(me).map((u) => u.id));
      const to = [...new Set(Array.isArray(b.to) ? b.to : [])].filter((id) => typeof id === 'string' && ids.has(id) && id !== me);
      const items = (Array.isArray(b.items) ? b.items : []).slice(0, MAX_ITEMS).map((s) => (s?.kind === 'book' ? sharedBooks(me, s.books) : cleanSeries(s))).filter(Boolean);
      if (!to.length) return send(res, 400, { error: 'Choose who to send it to' });
      if (!items.length) return send(res, 400, { error: 'Nothing to send' });
      const note = typeof b.note === 'string' ? b.note.trim().slice(0, MAX_NOTE) : '';
      const at = Date.now();
      const made = [];
      for (const id of to) {
        for (const series of items) {
          // sending the same series again moves it back to the top instead of listing it twice
          data.shares = data.shares.filter((s) => !(s.to === id && s.from === me && s.series.sourceId === series.sourceId && s.series.url === series.url));
          const share = { id: randomUUID(), from: me, to: id, series, note, at, seen: false };
          data.shares.push(share);
          made.push(share);
          emit(id, { type: 'share', share });
        }
        notifyShares(id, me);
        const theirs = data.shares.filter((s) => s.to === id);
        if (theirs.length > KEEP_SHARES) {
          const drop = new Set(theirs.sort((a, b2) => a.at - b2.at).slice(0, theirs.length - KEEP_SHARES).map((s) => s.id));
          data.shares = data.shares.filter((s) => !drop.has(s.id));
        }
      }
      save();
      return send(res, 200, { sent: made.length });
    }

    if (parts[0] === 'shares' && parts[1] === 'seen' && m === 'POST') {
      const b = await readJson(req);
      const only = Array.isArray(b.ids) ? new Set(b.ids) : null;
      let changed = 0;
      for (const s of data.shares) {
        if (s.to === me && !s.seen && (!only || only.has(s.id))) {
          s.seen = true;
          changed++;
        }
      }
      if (changed) {
        save();
        emit(me, { type: 'seen' });
      }
      return send(res, 200, { changed });
    }

    if (parts[0] === 'shares' && parts[1] && parts[2] === 'react' && m === 'POST') {
      const b = await readJson(req);
      const share = data.shares.find((x) => x.id === parts[1] && x.to === me && sees(me, x.from));
      if (!share) return send(res, 404, { error: 'No such recommendation' });
      const reaction = REACTIONS.includes(b.reaction) ? b.reaction : null;
      if (share.reaction === reaction) return send(res, 200, { share });
      // a book is added by saying so: it's theirs from then on
      if (reaction === 'added' && share.series.kind === 'book') giveBooks(share.from, me, share.series.books);
      share.reaction = reaction;
      share.seen = true;
      save();
      const ev = { type: 'share-reaction', id: share.id, reaction, by: me };
      emit(me, ev);
      emit(share.from, ev);
      if (reaction)
        notify(share.from, `r:${share.id}`, () => ({
          title: `${nameOf(me)} ${share.reaction === 'added' ? 'added' : 'liked'} ${share.series.kind === 'book' ? 'the book you shared' : 'your recommendation'}`,
          body: share.series.title,
          url: '/social?tab=sent',
          tag: `reaction-${share.id}`,
        }), () => !!share.reaction);
      return send(res, 200, { share });
    }

    if (parts[0] === 'shares' && parts[1] && m === 'DELETE') {
      const before = data.shares.length;
      data.shares = data.shares.filter((s) => !(s.id === parts[1] && (s.to === me || s.from === me)));
      if (data.shares.length !== before) {
        save();
        emit(me, { type: 'seen' });
      }
      return send(res, 200, { ok: true });
    }

    if (parts[0] === 'messages' && m === 'GET') {
      const other = url.searchParams.get('with') ?? EVERYONE;
      if (!target(me, other)) return send(res, 404, { error: 'No such conversation' });
      const key = convKey(me, other);
      const list = data.messages[key] ?? [];
      const at = Date.now();
      (data.reads[me] ??= {})[key] = at;
      save();
      emit(me, { type: 'read', with: other });
      // read receipts: the other person sees their messages were read
      if (!isShared(key)) emit(other, { type: 'seen-by', with: me, at });
      return send(res, 200, { messages: list.slice(-200), read: isShared(key) ? 0 : (data.reads[other]?.[key] ?? 0) });
    }

    if (parts[0] === 'images' && parts.length === 1 && m === 'POST') {
      const now = Date.now();
      const recent = (uploads.get(me) ?? []).filter((t) => now - t < 600e3);
      if (recent.length >= IMAGES_PER_10_MIN) return send(res, 429, { error: 'Too many pictures: wait a few minutes' });
      const buf = await readBody(req, MAX_ANIMATED);
      const type = imageType(buf);
      if (!type) return send(res, 400, { error: 'Send a PNG, JPEG, WebP or GIF picture' });
      if (!isAnimated(buf, type) && buf.length > MAX_IMAGE) return send(res, 400, { error: 'Too large (at most 4 MB)' });
      uploads.set(me, [...recent, now]);
      sweepImages();
      const id = randomUUID().replace(/-/g, '');
      mkdirSync(IMAGES(), { recursive: true });
      writeFileSync(imageFile(id), buf);
      data.images[id] = { owner: me, type, at: now, size: buf.length, used: null };
      save();
      return send(res, 200, { id, type });
    }

    if (parts[0] === 'images' && parts.length === 2 && m === 'GET') {
      const i = /^[a-f0-9]{32}$/.test(parts[1]) ? data.images[parts[1]] : null;
      if (!i || !canSee(me, i) || !existsSync(imageFile(parts[1]))) return send(res, 404, { error: 'No such picture' });
      res.writeHead(200, { 'Content-Type': i.type, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
      return res.end(readFileSync(imageFile(parts[1])));
    }

    if (parts[0] === 'daily' && (m === 'GET' || m === 'POST')) {
      const day = await handleDaily({ data, save, dropImage, keepImage: (c) => keepImage(c, null, EVERYONE) }, me, m === 'POST' ? await readJson(req) : null);
      return send(res, 200, day.players ? { ...day, players: day.players.filter((p) => sees(me, p.id)) } : day);
    }

    if (parts[0] === 'emojis' && parts.length === 1 && m === 'GET') return send(res, 200, { emojis: emojiView() });

    if (parts[0] === 'emojis' && parts.length === 1 && m === 'POST') {
      if (!req.user?.admin) return send(res, 403, { error: 'Only admins add emojis' });
      const b = await readJson(req);
      const name = String(b.name ?? '').toLowerCase().replace(/^:|:$/g, '');
      if (!EMOJI_NAME.test(name)) return send(res, 400, { error: 'Names are 2–32 characters: a–z, 0–9 and _' });
      if (data.emojis.some((e) => e.name === name)) return send(res, 400, { error: `There's already a :${name}:` });
      if (data.emojis.length >= MAX_EMOJIS) return send(res, 400, { error: `At most ${MAX_EMOJIS} emojis` });
      const i = typeof b.image === 'string' ? data.images[b.image] : null;
      if (!i || i.owner !== me || i.used) return send(res, 400, { error: 'Add the picture again' });
      if (i.size > MAX_EMOJI && i.type !== 'image/gif') return send(res, 400, { error: 'Too large for an emoji (at most 512 KB)' });
      i.used = 'emoji';
      data.emojis.push({ name, image: b.image, by: me, at: Date.now() });
      save();
      for (const id of streams.keys()) emit(id, { type: 'emojis', emojis: emojiView() });
      return send(res, 200, { emojis: emojiView() });
    }

    if (parts[0] === 'emojis' && parts.length === 2 && m === 'DELETE') {
      if (!req.user?.admin) return send(res, 403, { error: 'Only admins remove emojis' });
      const e = data.emojis.find((x) => x.name === parts[1]);
      if (!e) return send(res, 404, { error: 'No such emoji' });
      data.emojis = data.emojis.filter((x) => x !== e);
      dropImage(e.image);
      save();
      for (const id of streams.keys()) emit(id, { type: 'emojis', emojis: emojiView() });
      return send(res, 200, { emojis: emojiView() });
    }

    if (parts[0] === 'badges' && m === 'GET') {
      const u = visible(me).find((x) => x.id === parts[1]);
      if (!u) return send(res, 404, { error: 'No such account' });
      return send(res, 200, { badges: badgesOf(u.name, data.wins[u.id]), favorites: data.favorites[u.id] ?? [] });
    }

    if (parts[0] === 'scores' && m === 'GET') {
      const known = new Set(visible(me).map((u) => u.id));
      const best = (all) => Object.entries(all).filter(([id]) => known.has(id)).map(([id, wins]) => ({ id, wins })).sort((a, b) => b.wins - a.wins);
      return send(res, 200, { scores: best(data.wins), characters: best(data.characterWins) });
    }

    if (parts[0] === 'status' && m === 'POST') {
      const b = await readJson(req);
      const text = typeof b.text === 'string' ? b.text.trim().replace(/\s+/g, ' ') : '';
      if (text.length > MAX_STATUS) return send(res, 400, { error: `At most ${MAX_STATUS} characters` });
      if (text) data.statuses[me] = text;
      else delete data.statuses[me];
      save();
      emitAbout(me, { type: 'status', id: me, status: text });
      return send(res, 200, { status: text });
    }

    // a phone as the remote of a player on another of your devices: what one of them says goes to all of your own
    if (parts[0] === 'remote' && m === 'POST') {
      const b = await readJson(req);
      if (JSON.stringify(b).length > 3000) return send(res, 400, { error: 'Too large' });
      emit(me, { type: 'remote', msg: b });
      return send(res, 200, { ok: true });
    }

    // "Open on your phone": a series kept for the next phone of mine that opens the app or the site, once
    if (parts[0] === 'open' && !parts[1] && m === 'POST') {
      const series = cleanSeries((await readJson(req)).series);
      if (!series || series.sourceId === '0') return send(res, 400, { error: 'Which series?' });
      data.opens[me] = { series, at: Date.now() };
      save();
      emit(me, { type: 'open' });
      return send(res, 200, { ok: true });
    }
    if (parts[0] === 'open' && parts[1] === 'take' && m === 'POST') {
      const series = data.opens[me]?.series ?? null;
      delete data.opens[me];
      if (series) save();
      return send(res, 200, { series });
    }

    if (parts[0] === 'favorites' && m === 'POST') {
      const b = await readJson(req);
      const list = (Array.isArray(b.series) ? b.series : []).slice(0, MAX_FAVORITES).map(cleanSeries).filter(Boolean);
      if (list.length) data.favorites[me] = list;
      else delete data.favorites[me];
      save();
      return send(res, 200, { favorites: list });
    }

    if (parts[0] === 'groups' && parts.length <= 2 && m === 'POST') return handleGroups(res, me, parts[1], await readJson(req));

    if (parts[0] === 'announcement' && m === 'GET') {
      if (!req.user?.admin) return send(res, 403, { error: 'Only admins see this' });
      const known = accounts().map((u) => u.id);
      return send(res, 200, { text: data.announcement?.text ?? '', closed: (data.announcement?.seen ?? []).filter((x) => known.includes(x)).length, people: known.length });
    }

    if (parts[0] === 'announcement' && m === 'POST') {
      const b = await readJson(req);
      if (parts[1] === 'seen') {
        const a = data.announcement;
        if (a && a.id === b.id && !a.seen.includes(me)) a.seen.push(me);
        save();
        emit(me, { type: 'announcement', announcement: announcementFor(me) });
        return send(res, 200, { ok: true });
      }
      if (!req.user?.admin) return send(res, 403, { error: 'Only admins write announcements' });
      const text = typeof b.text === 'string' ? b.text.trim() : '';
      if (text.length > MAX_ANNOUNCEMENT) return send(res, 400, { error: `Announcements are at most ${MAX_ANNOUNCEMENT} characters` });
      data.announcement = text ? { id: randomUUID(), text, by: me, at: nowMs(), seen: [] } : null;
      save();
      for (const u of accounts()) {
        emit(u.id, { type: 'announcement', announcement: announcementFor(u.id) });
        if (text && u.id !== me) deliver(u.id, { title: `Announcement from ${nameOf(me)}`, body: text.slice(0, 200), url: '/', tag: 'announcement' });
      }
      return send(res, 200, { announcement: announcementFor(me) });
    }

    if ((parts[0] === 'plan' || parts[0] === 'game') && parts.length === 1 && m === 'POST') {
      const b = await readJson(req);
      const to = target(me, b.to);
      if (!to) return send(res, 404, { error: 'No such account' });
      const base = { id: randomUUID(), from: me };
      if (parts[0] === 'plan') {
        const series = cleanSeries(b.series);
        const when = Number(b.when);
        if (!series) return send(res, 400, { error: 'Choose what to watch' });
        if (!(when > Date.now() && when < Date.now() + 366 * 864e5)) return send(res, 400, { error: 'Choose a time to come, within a year' });
        const note = typeof b.note === 'string' ? b.note.trim().slice(0, 200) : '';
        if (!maySend(me)) return send(res, 429, { error: 'Slow down a little' });
        const message = { ...base, text: `Watch ${series.title} together${note ? `: ${note}` : ''}`, at: Date.now(), plan: { series, when, going: { [me]: true }, told: when - Date.now() <= REMIND_MS ? 1 : 0 } };
        post(me, to, message);
        return send(res, 200, { message });
      }
      const key = convKey(me, to);
      if (runningGame(key) || starting.has(key)) return send(res, 400, { error: "There's something to guess already" });
      if (!maySend(me)) return send(res, 429, { error: 'Slow down a little' });
      starting.add(key);
      try {
        const character = b.kind === 'character';
        const c = await (character ? pickCharacter() : pickCover());
        if (!c) return send(res, 400, { error: character ? 'No character to guess: AniList knows nobody from the series here' : 'No cover to guess: nobody here has a series whose cover can be shown' });
        const image = keepImage(c, me, key);
        data.games[base.id] = character ? { title: c.title, from: c.from } : c.title;
        const message = { ...base, text: character ? 'Who is this? Write their name here.' : 'Guess the cover! Write its title here.', at: Date.now(), game: { image, step: 0, ...(character && { kind: 'character' }) } };
        post(me, to, message);
        setTimeout(nextStep, GAME_STEP_MS, key, base.id).unref();
        return send(res, 200, { message });
      } finally {
        starting.delete(key);
      }
    }

    // a message of yours, or a reaction to one
    if (parts[0] === 'messages' && parts.length >= 2) {
      const raw = m === 'DELETE' ? {} : await readJson(req);
      const withId = m !== 'DELETE' ? raw.with : url.searchParams.get('with');
      const other = target(me, withId);
      if (!other) return send(res, 404, { error: 'No such conversation' });
      const key = convKey(me, other);
      const list = data.messages[key] ?? [];
      const msg = list.find((x) => x.id === parts[1]);
      if (!msg) return send(res, 404, { error: 'That message is gone' });

      if (parts.length === 2 && m === 'DELETE') {
        if (msg.from !== me) return send(res, 403, { error: 'You can delete only your own messages' });
        list.splice(list.indexOf(msg), 1);
        dropMessageFiles(msg);
        save();
        for (const [id, w] of convPeople(key)) emit(id, { type: 'message-deleted', with: w, id: msg.id });
        return send(res, 200, { ok: true });
      }

      if (parts.length === 2 && m === 'PATCH') {
        if (msg.from !== me) return send(res, 403, { error: 'You can edit only your own messages' });
        if (msg.poll || msg.plan || msg.game) return send(res, 400, { error: "This one can't be edited" });
        const text = typeof raw.text === 'string' ? raw.text.trim() : '';
        if (!text && !msg.image) return send(res, 400, { error: 'Write something first' });
        if (text.length > MAX_TEXT) return send(res, 400, { error: `Messages are at most ${MAX_TEXT} characters` });
        if (text !== msg.text) {
          msg.text = text;
          msg.edited = Date.now();
          // someone new in it sees it as a mention, but isn't notified
          msg.mentions = isShared(key) ? mentionsIn(text, me, peopleOf(key)) : [];
          changed(key, msg, 'text', 'edited', 'mentions');
        }
        return send(res, 200, { message: msg });
      }

      if (parts[2] === 'pin' && m === 'POST') {
        if (raw.pinned && !msg.pinned && list.filter((x) => x.pinned).length >= MAX_PINS) return send(res, 400, { error: `At most ${MAX_PINS} pinned messages` });
        if (raw.pinned) msg.pinned = { by: me, at: Date.now() };
        else delete msg.pinned;
        changed(key, msg, 'pinned');
        return send(res, 200, { ok: true });
      }

      if (parts[2] === 'going' && m === 'POST') {
        if (!msg.plan) return send(res, 400, { error: "That isn't a planned watch party" });
        if (typeof raw.going === 'boolean') msg.plan.going[me] = raw.going;
        else delete msg.plan.going[me];
        changed(key, msg, 'plan');
        return send(res, 200, { ok: true });
      }

      if ((parts[2] === 'vote' || parts[2] === 'close') && m === 'POST') {
        const poll = msg.poll;
        if (!poll) return send(res, 400, { error: "That isn't a poll" });
        if (poll.closed) return send(res, 400, { error: 'This poll has ended' });
        if (parts[2] === 'close') {
          if (msg.from !== me && !req.user?.admin) return send(res, 403, { error: 'Only whoever made the poll can end it' });
          poll.closed = Date.now();
        } else {
          if (raw.option !== null && !(Number.isInteger(raw.option) && poll.options[raw.option])) return send(res, 400, { error: 'No such option' });
          for (const o of poll.options) o.votes = o.votes.filter((x) => x !== me);
          if (raw.option !== null) poll.options[raw.option].votes.push(me);
        }
        save();
        for (const [id, w] of convPeople(key)) emit(id, { type: 'message-poll', with: w, id: msg.id, poll });
        return send(res, 200, { poll });
      }

      if (parts[2] === 'react' && m === 'POST') {
        const emoji = cleanEmoji(raw.emoji);
        if (!emoji) return send(res, 400, { error: 'Not an emoji' });
        const r = (msg.reactions ??= {});
        const who = r[emoji] ?? [];
        if (who.includes(me)) {
          r[emoji] = who.filter((x) => x !== me);
          if (!r[emoji].length) delete r[emoji];
        } else {
          if (!r[emoji] && Object.keys(r).length >= MAX_REACTIONS) return send(res, 400, { error: `At most ${MAX_REACTIONS} different reactions` });
          r[emoji] = [...who, me];
        }
        if (!Object.keys(r).length) delete msg.reactions;
        save();
        for (const [id, w] of convPeople(key)) emit(id, { type: 'message-reaction', with: w, id: msg.id, reactions: msg.reactions ?? {} });
        return send(res, 200, { reactions: msg.reactions ?? {} });
      }
    }

    // a message sent on to another conversation: its text and a copy of its picture, without who wrote it
    if (parts[0] === 'forward' && m === 'POST') {
      const b = await readJson(req);
      const from = target(me, b.with);
      const orig = from && (data.messages[convKey(me, from)] ?? []).find((x) => x.id === b.id);
      if (!orig) return send(res, 404, { error: 'That message is gone' });
      if (orig.poll || orig.plan || orig.game) return send(res, 400, { error: "This one can't be forwarded" });
      const to = target(me, b.to);
      if (!to) return send(res, 404, { error: 'No such account' });
      if (!maySend(me)) return send(res, 429, { error: 'Slow down a little' });
      const message = { id: randomUUID(), from: me, text: orig.text, at: Date.now(), forwarded: true };
      const picture = orig.image && data.images[orig.image];
      if (picture && existsSync(imageFile(orig.image))) {
        message.image = randomUUID().replaceAll('-', '');
        copyFileSync(imageFile(orig.image), imageFile(message.image));
        data.images[message.image] = { ...picture, owner: me, at: message.at, used: convKey(me, to) };
      }
      if (!message.text && !message.image) return send(res, 404, { error: 'That message is gone' });
      post(me, to, message);
      return send(res, 200, { message });
    }

    if (parts[0] === 'messages' && m === 'POST') {
      const b = await readJson(req);
      const text = typeof b.text === 'string' ? b.text.trim() : '';
      // a picture: one you uploaded and haven't sent yet
      const image = typeof b.image === 'string' && data.images[b.image]?.owner === me && !data.images[b.image].used ? b.image : null;
      if (b.image && !image) return send(res, 400, { error: 'That picture is gone: add it again' });
      if (!text && !image) return send(res, 400, { error: 'Write something first' });
      if (text.length > MAX_TEXT) return send(res, 400, { error: `Messages are at most ${MAX_TEXT} characters` });
      let poll = null;
      if (b.poll !== undefined) {
        const options = [...new Set((Array.isArray(b.poll) ? b.poll : []).map((o) => String(o).trim()).filter(Boolean))];
        if (!text) return send(res, 400, { error: 'Write a question first' });
        if (options.length < 2 || options.length > MAX_OPTIONS) return send(res, 400, { error: `A poll has 2 to ${MAX_OPTIONS} different options` });
        if (options.some((o) => o.length > MAX_OPTION)) return send(res, 400, { error: `Options are at most ${MAX_OPTION} characters` });
        poll = { options: options.map((o) => ({ text: o, votes: [] })) };
      }
      const to = target(me, b.to);
      if (!to) return send(res, 404, { error: 'No such account' });
      const now = Date.now();
      if (!maySend(me)) return send(res, 429, { error: 'Slow down a little' });
      const key = convKey(me, to);
      const message = { id: randomUUID(), from: me, text, at: now };
      if (poll) message.poll = poll;
      if (image) message.image = image;
      const mentions = isShared(key) ? mentionsIn(text, me, peopleOf(key)) : [];
      if (mentions.length) message.mentions = mentions;
      const list = data.messages[key] ?? [];
      // a reply carries a short copy of what it answers (in the same conversation), shown even if that one goes
      if (typeof b.replyTo === 'string') {
        const orig = list.find((x) => x.id === b.replyTo);
        if (!orig) return send(res, 404, { error: 'The message you replied to is gone' });
        message.reply = { id: orig.id, from: orig.from, text: plainText(messageText(orig)).slice(0, 200) };
      }
      if (image) data.images[image].used = key;
      post(me, to, message);
      // the title of the cover on show?
      const game = runningGame(key);
      if (game && text && (game.game.kind === 'character' ? isName : isTitle)(text, answerOf(game.id).title)) endGame(key, game, me);
      return send(res, 200, { message });
    }

    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
}
