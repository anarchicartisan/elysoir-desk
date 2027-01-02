'use strict';
const EACH = 30, HOLD = 30 * 60e3, KEEP = 60, WAIT = 4, BOSS = 'Rem', HIST = 40, QUICK = 15e3;
const $ = i => document.getElementById(i);
const el = (t, p = {}, ...k) => { const e = document.createElement(t); for (const a in p) a in e ? e[a] = p[a] : e.setAttribute(a, p[a]); e.append(...k); return e; };
const mem = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };
const FIL = { free: 'To send', mine: 'My emails', every: 'All emails' };
const VERB = { doing: 'started', sent: 'sent', replied: 'got a reply from', no: 'closed (said no)', bounced: 'closed (bounced)', '': 'put back' };
const now = () => Math.round(Date.now() + off); // the server's clock, so a wrong phone clock can't break anything
// India is always 5 and a half hours ahead, so the date is plain arithmetic. The formatters are made once: making one is slow.
const day = (t = now()) => new Date(t + 198e5).toISOString().slice(0, 10);
const fmt = o => { const f = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...o }); return t => f.format(t); };
const fTime = fmt({ hour: 'numeric', minute: '2-digit' }), fDate = fmt({ day: 'numeric', month: 'short' }), fWeek = fmt({ weekday: 'short' });
const clock = t => fTime(t);
const when = t => !t ? 'before this page' : day(t) === day() ? clock(t) : fDate(t) + ', ' + clock(t);
const size = n => !n ? '' : (n >= 1e6 ? n / 1e6 + 'M' : n / 1e3 + 'K') + '+ downloads';
const touch = matchMedia('(pointer:coarse)').matches;
let opens = {}; try { opens = JSON.parse(mem.get('ely-opens') || '{}'); } catch {}
let db, root, uid, me = null, names = [], bcc = '', off = 0, subs = [], keys = {}, asking = '', book = new Map(), state = new Map(), got = {}, tab = 'leads', fil = 'free', sel = null, busy = false, person = '', tt, drafts = {};
try { drafts = JSON.parse(mem.get('ely-drafts') || '{}'); } catch {}

const note = m => { $('note').hidden = !m; $('noteT').textContent = m || ''; };
const gate = (t, p) => { $('gate').hidden = false; $('desk').hidden = $('team').hidden = $('help').hidden = $('nav').hidden = $('goal').hidden = true; $('gT').textContent = t; $('gP').textContent = p; $('names').hidden = true; };
function toast(m, undo) { clearTimeout(tt); $('toast').hidden = false; $('toast').firstChild.textContent = m; const b = $('toast').lastChild; b.hidden = !undo; b.onclick = () => { $('toast').hidden = true; undo(); }; tt = setTimeout(() => $('toast').hidden = true, 6000); }
async function copy(t, m) { try { await navigator.clipboard.writeText(t); toast(m + ' copied'); } catch { toast('Copy was blocked. Press and hold the text to copy it.'); } }

// state: one record per lead, {st, by, at, m, d, h: [{st, by, at}]}
const S = l => { const s = state.get(l.id) || {}; return s.st === 'doing' && now() - s.at > HOLD ? { ...s, st: '' } : s; };
const mineNow = () => all().find(l => { const s = S(l); return s.st === 'doing' && s.by === me; });
// Smaller companies first: a founder may read the email there. The famous ones wait at the end of the line.
const big = l => l.z >= 1e6 ? 2 : l.z >= 5e5 ? 1 : 0;
// Leads that the robot took out of the queue are kept in the database but not shown.
const out = l => { const s = state.get(l.id); return s?.st === 'no' && s.by === 'Robot'; };
const all = () => [...book.values()].filter(l => l.day <= day() && !out(l)).sort((a, b) => big(a) - big(b) || (a.day < b.day ? -1 : a.day > b.day ? 1 : a.k - b.k));
// Some leads need our postal address in every email. It stands on the last line of their first email.
const addr = l => (/Instagram: @thechoice\.rat\n(.+)$/.exec(l.m1) || [])[1] || '', kind = l => l.t.replace(/, (add address to follow-up|needs Anurag's address)$/, '');
const badge = l => addr(l) ? el('b', { className: 'need', textContent: "Needs Anurag's address" }) : '', sign = (l, t) => addr(l) && !t.includes(addr(l)) ? t + '\n' + addr(l) : t;
const group = s => !s.st || s.st === 'doing' ? 'free' : s.st === 'no' || s.st === 'bounced' ? 'closed' : s.st;
const sentAt = s => s.sa || 0;
const live = s => !!s.st && s.st !== 'doing';

// History entries that were not undone. An entry can carry their reply (r), our answer (a), a follow-up (f) or an automatic reply (auto).
const real = s => (s.h || []).filter((x, i, h) => !x.fix && !h[i + 1]?.fix);
const repAt = s => { let t = 0; for (const x of [...(s.h || [])].reverse()) { if (x.st !== 'replied') break; t = x.at; } return t; };
const answered = s => !!real(s).pop()?.a;
const due = s => s.st === 'sent' && !!s.sa && now() - s.sa > (WAIT - 1) * 864e5 && day(s.sa) <= day(now() - WAIT * 864e5) && !real(s).some(x => x.f);
const waits = s => s.st === 'replied' && !answered(s); // a person wrote back and nobody has answered yet

class Taken extends Error {}
class Moved extends Error {}
const late = p => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no({ code: 'slow' }), 15000); })]).finally(() => clearTimeout(t)); };
// Short hiccups are retried. A refusal can also mean this phone's clock is off, so the time is checked again once.
async function steady(f) {
  const end = Date.now() + 14000;
  for (let i = 0; ; i++) {
    try { return await late(f()); } catch (e) {
      const again = ['aborted', 'unavailable', 'already-exists', 'failed-precondition', 'internal', 'unknown', 'cancelled'].includes(e?.code) || (e?.code === 'permission-denied' && i === 0);
      if (!again || i > 5 || Date.now() > end || navigator.onLine === false) throw e;
      if (e.code === 'permission-denied') await sync();
      await new Promise(ok => setTimeout(ok, 200 * 2 ** Math.min(i, 3) * (.5 + Math.random())));
    }
  }
}
// Every change reads the newest record first. `seen` is what this screen showed: if a teammate changed it since, nothing is overwritten.
async function change(l, st, x = {}) {
  const ref = root.collection('state').doc(l.id), seen = x.seen;
  if (st === 'doing' && !x.undo) { delete opens[l.id]; mem.set('ely-opens', JSON.stringify(opens)); }
  const begun = now();
  return steady(() => db.runTransaction(async tx => {
    const d = await tx.get(ref), s = (d.exists && d.data()) || {}, t = now(), last = s.h?.[s.h.length - 1];
    if (last && last.by === me && last.st === st && last.at >= begun) return s; // an earlier try did get through
    const held = s.st === 'doing' && s.by !== me && t - s.at < HOLD;
    if (seen !== undefined && (s.at || 0) !== seen) throw new Moved(live(s) || held ? s.by : '');
    if (!x.undo && (st === 'doing' || (st === 'sent' && !x.fix && !x.e)) && (held || live(s))) throw new Taken(s.by || '');
    const o = x.undo, own = !o && (st === 'doing' || (st === 'sent' && !x.fix && !x.e));
    const rec = { st, d: l.day, at: t, by: own ? me : o?.by || s.by || me, sa: o ? o.sa || 0 : own ? (st === 'sent' && !x.old ? t : 0) : s.sa || 0, m: x.m ?? (o ? o.m || '' : own ? '' : s.m || ''), op: o ? o.op || 0 : st === 'doing' ? 0 : s.op || (own && opens[l.id]) || 0 };
    rec.h = [...(s.h || []).slice(1 - HIST), { st, by: me, at: t, ...(o || x.fix || x.old ? { fix: 1 } : {}), ...x.e }];
    tx.set(ref, rec);
    return rec;
  }));
}
// Remembers that the email was really opened, and keeps the lead yours for another 30 minutes.
const opened = l => {
  if (opens[l.id]) return; opens[l.id] = now(); mem.set('ely-opens', JSON.stringify(opens)); keys.card = ''; draw();
  const ref = root.collection('state').doc(l.id);
  db.runTransaction(async tx => { const s = (await tx.get(ref)).data(); if (s?.st === 'doing' && s.by === me) tx.set(ref, { ...s, op: opens[l.id], at: now() }); }).catch(() => {});
};
async function run(f) {
  if (busy) return; busy = true; draw();
  try { await f(); note(''); } catch (e) {
    if (e instanceof Taken) toast(`${e.message || 'Someone'} already has this one. Take another.`);
    else if (e instanceof Moved) toast('A teammate changed this one just now. Look again before you tap.');
    else console.warn(e?.code || e), note(e?.code === 'permission-denied' ? "You're not allowed to save that. Reload the page and enter your PIN again." : navigator.onLine === false ? "You're offline. Nothing is lost. Try again when you're back online." : e?.code === 'slow' ? 'Your internet is slow. Wait a moment and look at this lead again before you tap.' : e?.code === 'resource-exhausted' ? 'The free daily limit is used up. It starts again tomorrow.' : "That didn't save. Try once more.");
  }
  busy = false; draw();
}
const next = () => run(async () => {
  const m = mineNow();
  if (m) { show(m); toast('Finish this one first, or give it back.'); return; }
  // Everyone starts at a different place in the line, so four taps at once land on four leads.
  const line = all().filter(l => !S(l).st), i = Math.min(names.indexOf(me), Math.max(0, line.length - 1));
  for (const l of [...line.slice(i), ...line.slice(0, i)].slice(0, 12)) {
    try { await change(l, 'doing'); show(l); return; } catch (e) { if (!(e instanceof Taken)) throw e; }
  }
  if (line.length > 12) throw { code: 'busy' };
  toast('No leads left to send. New ones arrive tomorrow.');
});
function show(l) { sel = l.id; tab = 'leads'; }
const mark = (l, st) => run(async () => {
  const old = state.get(l.id) || {}, text = drafts[l.id], first = st === 'sent' && !live(old), seen = old.at || 0;
  // A lead you were still writing may have been renewed by "opened", so only check the owner for the first send.
  const rec = await change(l, st, first ? { m: text && text !== l.m1 ? text.slice(0, 5000) : '' } : { seen, fix: live(old) && (st === 'sent' || group(old) === 'closed') });
  sel = first ? null : l.id; if (first) swap = true, homeY = 0; delete panel[l.id];
  const n = mine(me).today + (first && state.get(l.id)?.at !== rec.at ? 1 : 0);
  toast(first ? (n && n % 15 === 0 ? `That is ${n} today from you. Switch to another Gmail, or stop here.` : `${l.c} sent. That is ${n} from you today.`) : st === '' ? `${l.c} is free for anyone again` : `${l.c}: ${st === 'no' ? 'said no' : st}`,
    () => run(async () => { await change(l, live(old) ? old.st : 'doing', { seen: rec.at, undo: live(old) ? old : { ...old, by: me } }); sel = l.id; if (first && rec.m) drafts[l.id] = rec.m; keys.card = ''; }));
  if (first) { delete drafts[l.id]; mem.set('ely-drafts', JSON.stringify(drafts)); }
});
function mine(p) {
  const t = day(), r = { today: 0, week: {}, replies: 0, last: 0, total: 0, quick: 0, auto: 0 };
  for (const l of book.values()) { const s = S(l); if (!live(s) || s.by !== p) continue; const a = sentAt(s); r.total++; if (s.st === 'replied') s.sa && repAt(s) - s.sa < 18e5 && !real(s).some(x => x.r || x.a) ? r.auto++ : r.replies++; if (!a) continue; if (!s.op || a - s.op < QUICK) r.quick++; const d = day(a); r.week[d] = (r.week[d] || 0) + 1; if (d === t) r.today++; r.last = Math.max(r.last, a); }
  return r;
}

const pic = (src, name, alt, txt) => el('div', { className: 'pic' }, el('img', { src, alt }), el('div', {}, el('p', { textContent: txt }), el('a', { className: 'btn', href: src, download: name, textContent: 'Save picture' })));
// Opens Meta's own public ad library, so anyone can see in one tap if a company pays for Facebook or Instagram ads.
const ads = l => el('a', { className: 'btn', target: '_blank', rel: 'noopener', textContent: 'See their Meta ads', href: 'https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&media_type=all&search_type=keyword_unordered&q=' + encodeURIComponent(l.c) });
// A part that stays closed until someone needs it, and stays open while the page updates.
const folds = new Set(), panel = {};
const fold = (key, title, ...kids) => { const d = el('details', {}, el('summary', { textContent: title }), el('div', { className: 'fold' }, ...kids)); d.open = folds.has(key); d.firstChild.onclick = () => d.open ? folds.delete(key) : folds.add(key); return d; };
const go2 = (l, p) => { p ? panel[l.id] = p : delete panel[l.id]; $('toast').hidden = true; keys.card = ''; draw(); };
function card(l) {
  const box = $('lead');
  const s = S(l), k = [l.id, s.st, s.by, s.at, (s.h || []).length, busy, me, !!opens[l.id], bcc, panel[l.id], due(s)].join('|');
  if (keys.card === k) return;
  const typing = /^(msg|rep|ans)$/.test(document.activeElement?.id) ? [document.activeElement.id, document.activeElement.selectionStart, document.activeElement.selectionEnd, document.activeElement.scrollTop] : null;
  keys.card = k;
  const B = (st, t, c) => el('button', { textContent: t, className: c || '', disabled: busy, onclick: () => mark(l, st) });
  const f = (a, b, n) => el('div', { className: 'f' }, el('span', {}, el('small', { textContent: a }), b), el('button', { textContent: 'Copy', ariaLabel: 'Copy ' + n, onclick: () => copy(b, n) }));
  const P = [], text = s.m || l.m1, own = s.st === 'doing' && s.by === me, did = s.op || opens[l.id] > s.at - HOLD && opens[l.id];
  if (own) {
    const ta = el('textarea', { id: 'msg', value: drafts[l.id] ?? l.m1 });
    const A = el('a', { className: 'btn', textContent: 'Open email app' }), G = el('a', { className: 'btn', target: '_blank', rel: 'noopener', textContent: 'Open in Gmail' });
    const link = () => { const E = encodeURIComponent, m = ta.value; A.href = 'mailto:' + l.e + '?subject=' + E(l.s) + (bcc ? '&bcc=' + E(bcc) : '') + '&body=' + E(m.replace(/\n/g, '\r\n')); G.href = 'https://mail.google.com/mail/?view=cm&fs=1&to=' + E(l.e) + '&su=' + E(l.s) + (bcc ? '&bcc=' + E(bcc) : '') + '&body=' + E(m); };
    link(); ta.oninput = () => { drafts[l.id] = ta.value; mem.set('ely-drafts', JSON.stringify(drafts)); link(); };
    const two = touch ? [A, G] : [G, A]; two[0].classList.add('main'); A.onclick = G.onclick = () => { setTimeout(() => opened(l), 50); };
    const wide = folds.has('msg'), flip = () => { wide ? folds.delete('msg') : folds.add('msg'); keys.card = ''; draw(); };
    P.push(wide ? el('div', { className: 'fold' }, el('div', {}, el('label', { htmlFor: 'msg', textContent: 'Email to ' + l.e }), ta), f('Subject', l.s, 'Subject'), ...(bcc ? [f('Bcc, so Rem has a copy', bcc, 'Bcc address')] : []), el('div', { className: 'row' }, el('button', { textContent: 'Copy message', onclick: () => { copy(ta.value, 'Message'); opened(l); } }), el('button', { textContent: 'Close the text', onclick: flip })))
        : el('div', { className: 'pre' }, el('p', { textContent: ta.value.replace(/^(hi|hello)[^\n]*,\s*\n/i, '').replace(/\s+/g, ' ').trim() }), el('button', { className: 'more', textContent: 'Read or change the email', onclick: flip })),
      el('div', { className: 'row' }, ...two), pic('first.jpg', 'elysoir-still.jpg', 'An Elysoir still: a tired man asleep at his desk at 4 am', 'Add this picture to the email.'),
      el('div', {}, el('button', { textContent: 'Mark as sent', className: 'big' + (did ? ' on' : ''), disabled: busy || !did, onclick: () => mark(l, 'sent') }), el('p', { className: 'dim under', textContent: did ? `This company is yours until ${clock(s.at + HOLD)}.` : 'Unlocks after you open the email.' })),
      el('div', {}, fold('more' + l.id, 'More options', el('div', { className: 'row' }, B('', 'Give it back'), ads(l))), el('button', { className: 'link', textContent: 'How to use', onclick: () => go('help') })));
  } else if (!s.st) {
    P.push(el('button', { className: 'main big', textContent: 'Take this lead', disabled: busy, onclick: () => run(() => change(l, 'doing')) }), fold('msg', 'Read the email', f('To', l.e, 'Email address'), f('Subject', l.s, 'Subject'), el('div', { className: 'msg', textContent: l.m1 })), fold('more' + l.id, 'More options', ads(l)));
  } else if (s.st === 'doing') {
    P.push(el('p', { className: 'say', textContent: `${s.by} is writing to them now, since ${clock(s.at)}. Pick another one.` }), el('button', { className: 'main big', textContent: 'Get my next lead', disabled: busy, onclick: next }));
  } else {
    P.push(...talk(l, s, B));
  }
  box.replaceChildren(el('div', { className: 'top' }, el('h2', { textContent: l.c }), el('p', { textContent: [kind(l), l.co, size(l.z)].filter(Boolean).join(' · ') }), addr(l) ? el('p', { className: 'needs' }, badge(l), ' It is already at the end of every ready text. Keep it there.') : '', live(s) ? el('div', { className: 'adr' }, el('span', { textContent: l.e }), el('button', { textContent: 'Copy', ariaLabel: 'Copy email address', onclick: () => copy(l.e, 'Email address') })) : ''), el('div', { className: 'in' }, ...P));
  if (typing && $(typing[0])) { const t = $(typing[0]); t.focus({ preventScroll: true }); t.setSelectionRange(typing[1], typing[2]); t.scrollTop = typing[3]; }
}
// Ready answers. Everyone can change them before sending.
// The postal address is never in this file. It is read from the lead's own first email.
const C = l => l.c, END = '\n\nElysoir';
const ANS = {
  yes: ['They are interested', l => l.m2],
  price: ['They ask the price', l => `Thanks for asking!\n\nWe can start with one trial reel for $24.99. That's a 35 to 40 second animated story with almost no words, made for ${C(l)}.\n\nWe also have monthly plans, but starting with the trial reel is fine.\n\nWant me to send the story idea I have for ${C(l)}?` + END],
  show: ['They want examples', l => `Of course. I've added stills from our own work: how a scene starts, and how it looks when it's finished. You can see more on Instagram: @elysoir.studios\n\nI also have a story idea made for ${C(l)}. Want me to send it?` + END],
  how: ['They ask how it works', l => `It's simple:\n\n1. I send you a story idea for ${C(l)}.\n2. You tell me what to change.\n3. We make it and send you the finished video.\n\nThe trial reel is $24.99. Want me to send the idea?` + END],
  later: ['Not now', l => `No problem, and thanks for telling me.\n\nI won't keep writing. If you ever want a short animated story for ${C(l)}, just reply here.` + END],
  other: ['They sent me to someone else', () => `Thank you, that helps a lot. I'll write to them.\n\nHave a good day!` + END]
};
const guess = t => { t = (t || '').toLowerCase(); return /price|cost|charge|rate|budget|how much|quote|fee/.test(t) ? 'price' : /example|portfolio|sample|previous work|showreel|see your work|your work/.test(t) ? 'show' : /not (interested|looking|now|at the moment|right now)|no budget|no thank|unfortunately|in the future/.test(t) ? 'later' : /how (does|do|would|will)|process|how long|timeline/.test(t) ? 'how' : /forward|contact .*@|reach out to|colleague|right person|marketing team/.test(t) ? 'other' : 'yes'; };
const follow = l => sign(l, l.t === 'Agency' ? `Hi ${l.c} team,\n\nJust checking if my last email reached you. We're a small animation studio, and we can help when your team is busy.\n\nShould I send a few more stills?\n\nElysoir\nInstagram: @elysoir.studios\nReply 'no' and I won't write again.` : `Hi ${l.c} team,\n\nJust checking if my last email reached you. I still have that short story idea for ${l.c}.\n\nShould I send it here?\n\nElysoir\nInstagram: @elysoir.studios\nReply 'no' and I won't write again.`);
const saveDraft = (k, v) => { v ? drafts[k] = v : delete drafts[k]; mem.set('ely-drafts', JSON.stringify(drafts)); };
// Adds one step to the conversation: e is what goes in the history.
const step = (l, st, e, msg, clear) => run(async () => {
  const old = state.get(l.id) || {}, rec = await change(l, st, { seen: old.at || 0, e });
  (clear || []).forEach(k => saveDraft(l.id + k, '')); panel[l.id] = 'help'; keys.card = '';
  toast(msg, () => run(async () => { await change(l, old.st, { seen: rec.at, undo: old }); if (e.r) saveDraft(l.id + ':r', e.r); keys.card = ''; }));
});
// The conversation with one company, then only the next thing to do.
function talk(l, s, B) {
  const ta = (id, k, v, ph) => el('textarea', { id, className: 'short', value: drafts[l.id + k] ?? v, placeholder: ph || '', maxLength: 3000, oninput: e => saveDraft(l.id + k, e.target.value) });
  const H = real(s), last = H[H.length - 1], mode = panel[l.id], ours = s.by === me, chat = [];
  const bub = (who, t, txt, us, i) => {
    const long = us && txt.length > 170, key = l.id + 'b' + i, b = el('div', { className: 'bub' + (us ? ' us' : '') }, el('small', { textContent: who + (t ? ', ' + when(t) : '') }));
    if (!long) b.append(txt);
    else { const open = folds.has(key); b.append(open ? txt : txt.replace(/\s+/g, ' ').slice(0, 90).trim() + '...', el('button', { className: 'more', textContent: open ? 'Show less' : 'Read it all', onclick: () => { open ? folds.delete(key) : folds.add(key); keys.card = ''; draw(); } })); }
    return b;
  };
  const say = (who, t, txt, us) => chat.push(bub(who, t, txt, us, chat.length));
  say(s.by + ' sent', s.sa, s.m || l.m1, 1);
  for (const x of H) if (x.f) say(x.by + ' followed up', x.at, follow(l), 1); else if (x.auto) say('Automatic reply', x.at, 'Not from a person.'); else if (x.r) say(l.c, x.at, x.r); else if (x.a) say(x.by + ' answered', x.at, x.a, 1); else if (x.st === 'replied') say(l.c, x.at, 'They replied. The text is not here yet.'); else if (x.st === 'no') say(l.c, x.at, 'They said no.');
  const todo = due(s) ? 'follow' : waits(s) ? 'answer' : '', open = s.st === 'sent' || s.st === 'replied', noText = todo === 'answer' && !last?.r;
  const find = touch ? '' : el('a', { className: 'btn', target: '_blank', rel: 'noopener', textContent: 'Find it in Gmail', href: 'https://mail.google.com/mail/#search/' + encodeURIComponent(l.e) });
  const box = (title, ...kids) => el('section', { className: 'now' }, el('h3', { textContent: title }), ...kids);
  const paste = () => el('p', { className: 'dim', textContent: 'In Gmail, open the email you sent them, tap Reply and paste.' });
  const wrote = t => el('button', { className: 'main big', textContent: t, onclick: () => { go2(l, 'paste'); $('rep')?.focus(); } });
  let N = '';
  if (!open) N = box(s.st === 'no' ? 'They said no' : 'The address did not work', el('p', { textContent: 'Finished. Nobody should email them again.' }));
  else if (!ours && !mode) N = box(todo ? `${s.by} needs to ${todo === 'follow' ? 'follow up' : 'answer'}` : `${s.by} is waiting for them`, el('button', { textContent: 'Help with this one', onclick: () => go2(l, 'help') }));
  else if (mode === 'paste' || (noText && mode !== 'answer')) {
    const rep = ta('rep', ':r', '', 'Copy their email from Gmail and paste it here');
    N = box('Paste their reply', rep, el('div', { className: 'row' },
      el('button', { className: 'main', textContent: 'Save their reply', disabled: busy, onclick: () => { if (!rep.value.trim()) { rep.focus(); return toast('Paste their reply first'); } step(l, 'replied', { r: rep.value.trim().slice(0, 3000) }, 'Reply saved', [':r', ':a', ':k']); } }),
      el('button', { textContent: 'It was automatic', disabled: busy, onclick: () => step(l, 'sent', { auto: 1 }, 'Still waiting for a person', [':r', ':a', ':k']) })),
      el('p', { className: 'dim', textContent: 'Automatic means a robot sent it, like "We got your message".' }), mode === 'paste' ? el('button', { className: 'link', textContent: 'Cancel', onclick: () => go2(l, noText ? '' : 'help') }) : '');
  } else if (todo === 'follow') N = box('Send one short follow-up', el('div', { className: 'msg', textContent: follow(l) }), paste(), el('div', { className: 'row' }, el('button', { className: 'main', textContent: 'Copy follow-up', onclick: () => copy(follow(l), 'Follow-up') }), find, el('button', { textContent: 'I sent the follow-up', disabled: busy, onclick: () => step(l, 'sent', { f: 1 }, 'Follow-up saved') })), el('button', { className: 'link', textContent: 'They already replied', onclick: () => go2(l, 'paste') }));
  else if (todo) {
    const k = drafts[l.id + ':k'] || guess(last?.r), ans = ta('ans', ':a', sign(l, ANS[k][1](l)));
    const pick = el('select', { id: 'pick', onchange: e => { saveDraft(l.id + ':a', ''); saveDraft(l.id + ':k', e.target.value); keys.card = ''; draw(); } }, ...Object.entries(ANS).map(([n, [t]]) => el('option', { value: n, textContent: t, selected: n === k })));
    N = box('Answer them', el('div', {}, el('label', { htmlFor: 'pick', textContent: 'What did they say?' }), pick), el('div', {}, el('label', { htmlFor: 'ans', textContent: 'Your answer. You can change it.' }), ans),
      k === 'yes' || k === 'show' ? fold('pics', 'Add these 2 pictures', pic('process.jpg', 'elysoir-process.jpg', 'Stages of an Elysoir scene, from sketch to finished frame', 'How we make it.'), pic('finished.jpg', 'elysoir-finished.jpg', 'A finished Elysoir frame', 'A finished frame.')) : '',
      paste(), el('div', { className: 'row' }, el('button', { className: 'main', textContent: 'Copy answer', onclick: () => copy(ans.value, 'Answer') }), find, el('button', { textContent: 'I sent this answer', disabled: busy, onclick: () => ans.value.trim() && step(l, 'replied', { a: ans.value.trim().slice(0, 3000) }, 'Answer saved', [':a', ':k']) })));
  } else {
    const d = s.sa && fDate(s.sa + WAIT * 864e5);
    N = box('Waiting for them', el('p', { textContent: s.st === 'replied' ? 'You answered. Nothing to do until they write again.' : H.some(x => x.f) ? 'The follow-up is sent. Nothing more to do.' : d ? `Nothing to do now. If they stay quiet, follow up on ${d}.` : 'Nothing to do now.' }), wrote(s.st === 'replied' ? 'They wrote again' : 'They replied'));
  }
  const rest = !open ? [B(H.some(x => x.st === 'replied') ? 'replied' : 'sent', 'That was a mistake')] : [B('no', 'They said no'), ...(s.st === 'sent' ? [B('bounced', 'It bounced'), B('', 'Not sent after all')] : todo && !noText ? [el('button', { textContent: 'They wrote again', onclick: () => go2(l, 'paste') })] : noText && mode !== 'answer' ? [el('button', { textContent: 'Answer without pasting', onclick: () => go2(l, 'answer') })] : [])];
  return [el('div', { className: 'chat' }, ...chat), N, fold('more' + l.id, 'More options', el('div', { className: 'row' }, ...rest, ads(l)))];
}
const tell = s => due(s) ? 'Follow up' : waits(s) ? 'Answer them' : { sent: 'Waiting', replied: 'Answered', no: 'Said no', bounced: 'Bounced' }[s.st] || (s.st === 'doing' ? s.by + ' is writing' : '');
function rowOf(l) {
  const s = S(l), a = live(s);
  return el('button', { className: due(s) || waits(s) ? 'hot' : s.st || '', onclick: () => { show(l); draw(); } }, el('span', {}, l.c, el('small', { textContent: a ? s.by + (sentAt(s) ? ', ' + when(sentAt(s)) : '') : [kind(l), size(l.z)].filter(Boolean).join(' · ') }), badge(l)), el('i', { textContent: tell(s) }));
}
let view, homeY = 0, swap = false, popped = false, many = false, feedAll = false;
try { history.scrollRestoration = 'manual'; } catch {}
function draw() {
  if (!got.book || !got.state || !got.meta) return;
  if (sel && !book.has(sel)) sel = null;
  const v = tab === 'leads' ? sel || 'home' : tab, turned = v !== view;
  if (turned) {
    if (view === 'home' && !swap) homeY = scrollY;
    if (!popped) { const n = history.state?.n || 0; view && !swap ? history.pushState({ v, n: n + 1 }, '') : history.replaceState({ v, n: view ? n : 0 }, ''); }
    if (view && !swap) $('toast').hidden = true;
    view = v; swap = false;
  }
  $('gate').hidden = true; $('nav').hidden = $('goal').hidden = false; $('home').hidden = !!sel; $('lead').hidden = $('back').hidden = !sel; $('meB').textContent = me; $('meB').setAttribute('aria-label', 'You are ' + me + '. Switch person');
  $('tTeam').className = tab === 'team' ? 'on' : ''; $('desk').hidden = tab !== 'leads'; $('team').hidden = tab !== 'team'; $('help').hidden = tab !== 'help';
  const A = all(), sum = names.reduce((n, p) => n + mine(p).today, 0);
  const GOAL = EACH * Math.max(1, names.length), my = mine(me).today; $('goalT').replaceChildren(el('span', {}, 'You sent ', el('b', { textContent: my + ' of ' + EACH }), ' today'), el('span', { textContent: `Team ${sum} of ${GOAL}` })); $('goalB').style.width = Math.min(100, my / EACH * 100) + '%';
  $('how').className = mine(me).total ? 'link' : ''; const held = mineNow(); $('next').disabled = busy; $('next').textContent = held ? 'Continue with ' + held.c : 'Get my next lead';
  const jobs = A.filter(l => { const s = S(l); return s.by === me && (due(s) || waits(s)); }).length; $('jobs').hidden = !jobs; $('jobs').textContent = jobs === 1 ? '1 company needs you today' : jobs + ' companies need you today';
  const q = $('q').value.trim().toLowerCase(), who = person || me, inF = (l, k) => { const s = S(l); return k === 'free' ? group(s) === k : live(s) && (k === 'every' || s.by === who); };
  const hit = A.filter(l => q ? [l.c, l.t, l.co, l.e, S(l).by].join(' ').toLowerCase().includes(q) : inF(l, fil)), hot = l => { const s = S(l); return due(s) || waits(s) ? 1 : 0; };
  if (fil !== 'free' && !q) { const K = new Map(hit.map(l => [l, hot(l) * 1e14 + sentAt(S(l))])); hit.sort((a, b) => K.get(b) - K.get(a)); }
  const ck = JSON.stringify([fil, q, who, me, ...Object.keys(FIL).map(k => A.filter(l => inF(l, k)).length)]);
  if (keys.chips !== ck) keys.chips = ck, $('chips').replaceChildren(...Object.entries(FIL).map(([k, t]) => el('button', { className: k === fil && !q ? 'on' : '', ariaPressed: String(k === fil && !q), onclick: () => { if (k !== fil || k !== 'mine') person = ''; fil = k; many = false; $('q').value = ''; draw(); } }, k === 'mine' && who !== me ? who + "'s emails" : t, el('small', { textContent: A.filter(l => inF(l, k)).length }))));
  if (sel) card(book.get(sel)); else keys.card = '';
  const cap = many ? 400 : 15, lk = JSON.stringify([q, fil, who, day(), many, hit.length, hit.slice(0, cap).map(l => { const s = S(l); return [l.id, s.st, s.by, s.at, hot(l)]; })]);
  if (keys.list !== lk) keys.list = lk, $('list').replaceChildren(...(hit.length ? hit.slice(0, cap).map(l => el('li', {}, rowOf(l))) : [el('li', { className: 'empty', textContent: q ? 'Nothing matches that.' : fil === 'free' ? 'All sent for now. New companies arrive tomorrow.' : 'No emails sent yet.' })]));
  $('all').hidden = hit.length <= cap; $('all').textContent = `Show all ${hit.length}`;
  if (tab === 'team') team(A);
  document.querySelectorAll('.boss').forEach(e => e.hidden = me !== BOSS);
  if (turned) scrollTo(0, v === 'home' ? homeY : 0);
}
function team(A) {
  const days = [...Array(7)].map((_, i) => now() - (6 - i) * 864e5), R = names.map(p => [p, mine(p)]);
  $('ppl').replaceChildren(...R.map(([p, r]) => {
    const w = A.find(l => { const s = S(l); return s.st === 'doing' && s.by === p; });
    return el('li', {}, el('button', { ariaLabel: 'See what ' + p + ' sent', onclick: () => { person = p; fil = 'mine'; many = false; $('q').value = ''; sel = null; homeY = 0; go('leads'); } },
      el('span', {}, p, el('small', { textContent: w ? 'Writing to ' + w.c + ' now' : r.last ? 'Last sent ' + when(r.last) : 'Nothing sent yet' }), el('small', { textContent: `${r.total} sent in all, ${r.replies} ${r.replies === 1 ? 'reply' : 'replies'}` })), el('i', { className: 'n' }, r.today, el('small', { textContent: 'today' }))));
  }));
  $('week').replaceChildren(fold('week', 'Last 7 days', ...R.map(([p, r]) => el('div', {}, el('span', { className: 'lab', textContent: p }), el('div', { className: 'wk' }, ...days.map((d, i) => el('span', { className: i === 6 ? 't' : '' }, i === 6 ? 'Today' : fWeek(d), el('b', { textContent: r.week[day(d)] || 0 })))),
    r.auto ? el('p', { className: 'dim', textContent: `${r.auto} replies came within 30 minutes, so probably automatic. Not counted.` }) : '', r.quick ? el('p', { className: 'dim', textContent: `${r.quick} marked as sent within 15 seconds of opening.` }) : ''))));
  const pk = names + '|' + busy; if (keys.pins !== pk) keys.pins = pk, $('pins').replaceChildren(...names.filter(p => p !== BOSS).map(p => el('button', { textContent: 'Reset ' + p + "'s PIN", disabled: busy, onclick: () => run(async () => { await late(root.collection('pins').doc(p).delete()); toast(p + ' can choose a new PIN now'); }) })));
  const F = A.flatMap(l => (S(l).h || []).filter((x, i, h) => !x.fix && x.st !== 'doing' && !h[i + 1]?.fix).map(x => ({ ...x, l }))).sort((a, b) => b.at - a.at).slice(0, feedAll ? 60 : 8); $('feedB').hidden = feedAll || F.length < 8;
  // Who, what, when, and the first words of the text.
  const did = x => x.f ? `${x.by} followed up with ${x.l.c}` : x.a ? `${x.by} answered ${x.l.c}` : x.auto ? `${x.l.c} sent an automatic reply` : x.r ? `${x.l.c} replied to ${S(x.l).by}` : x.st === 'sent' ? `${x.by} emailed ${x.l.c}` : `${x.by} ${VERB[x.st]} ${x.l.c}`;
  const words = x => (x.f ? follow(x.l) : x.a || x.r || (x.st === 'sent' && !x.auto ? S(x.l).m || x.l.m1 : '')).replace(/^(hi|hello)[^\n]*,\s*\n/i, '').replace(/\s+/g, ' ').trim().slice(0, 90);
  $('feed').replaceChildren(...(F.length ? F.map(x => el('li', {}, el('button', { onclick: () => { show(x.l); draw(); } }, el('span', {}, did(x), words(x) ? el('small', { className: 'one', textContent: words(x) }) : ''), el('i', { textContent: when(x.at) })))) : [el('li', { className: 'empty', textContent: 'Nothing yet. The first email sent shows up here.' })]));
  $('dBtn').disabled = busy;
}
function go(t) { tab = t; draw(); scrollTo(0, 0); }
// The name at the top always leads to a clean home page. Back, and the phone's own back swipe, go one step back.
$('tLeads').onclick = () => { fil = 'free'; person = ''; many = false; $('q').value = ''; sel = null; homeY = 0; go('leads'); };
$('how').onclick = () => go('help'); $('back').onclick = $('back2').onclick = $('back3').onclick = () => { if (history.state?.n > 0) history.back(); else { sel = null; go('leads'); } };
addEventListener('popstate', e => { if (!me || !$('gate').hidden || !e.state) return; const v = e.state.v; tab = v === 'team' || v === 'help' ? v : 'leads'; sel = tab !== 'leads' || v === 'home' ? null : v; popped = true; try { draw(); } finally { popped = false; } });
$('tTeam').onclick = () => { sel = null; go('team'); }; $('next').onclick = () => { const m = mineNow(); if (m) { show(m); draw(); } else next(); };
$('jobs').onclick = () => { const a = all().filter(l => S(l).by === me), l = a.find(l => waits(S(l))) || a.find(l => due(S(l))); if (l) show(l); draw(); };
$('q').oninput = () => { many = false; draw(); }; $('all').onclick = () => { many = true; draw(); }; $('feedB').onclick = () => { feedAll = true; draw(); };
$('meB').onclick = () => { asking = ''; who(); };
$('done').onsubmit = e => {
  e.preventDefault(); const a = +$('dA').value, b = +$('dB').value, r = [...book.values()].filter(l => l.x && l.x >= Math.min(a, b) && l.x <= Math.max(a, b) && !S(l).st);
  if (!r.length) return toast('No unsent leads have those numbers');
  run(async () => { let n = 0; for (const l of r) { try { await change(l, 'sent', { old: 1 }); n++; } catch (e) { if (!(e instanceof Taken)) throw e; } } toast(n + ' marked as sent'); });
};
$('add').onsubmit = e => { e.preventDefault(); const n = $('nm').value.trim().replace(/[^\p{L}\p{N} ._-]/gu, ''); if (!n) return; if (n.toLowerCase() === 'robot' || names.some(x => x.toLowerCase() === n.toLowerCase())) return toast(n + ' is already taken'); run(async () => { await late(root.collection('meta').doc('team').set({ names: [...names, n] })); $('nm').value = ''; toast(n + ' added. Send them the link.'); }); };
$('box').onsubmit = e => { e.preventDefault(); const v = $('bcc').value.trim(); run(async () => { await late(root.collection('meta').doc('inbox').set({ bcc: v })); toast(v ? 'Every new email now copies that inbox' : 'Proof copies are off'); }); };
setInterval(() => draw(), 30e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { sync(); draw(); } });
addEventListener('offline', () => note("You're offline. You can read, but wait before you mark anything.")); addEventListener('online', () => note(''));

// The web server tells the right time.
async function sync() { try { const a = Date.now(), r = await fetch('config.js?t=' + a, { method: 'HEAD', cache: 'no-store' }), b = Date.now(), d = Date.parse(r.headers.get('date')); if (d) { const o = Math.round(d + 500 - (a + b) / 2); off = Math.abs(o) > 3000 ? o : 0; } } catch {} }

// This device remembers what it already knows, so each visit only downloads what changed. That keeps the free database free.
const store = 'ely-state', remember = () => { clearTimeout(remember.t); remember.t = setTimeout(() => { try { mem.set(store, JSON.stringify([root.id, [...state]])); } catch { mem.set(store, null); } }, 800); };
const recall = from => { let last = 0; try { const [c, a] = JSON.parse(mem.get(store) || '[]'); if (c === root.id) for (const [k, v] of a) if (v.d >= from) { state.set(k, v); last = Math.max(last, v.at || 0); } } catch {} return Math.min(last, now()) - 15 * 60e3; };
const stop = () => { clearTimeout(remember.t); subs.forEach(f => f()); subs = []; got = { meta: got.meta }; book.clear(); state.clear(); keys = {}; };
function who(msg) {
  stop(); me = null; sel = null; person = ''; fil = 'free'; $('toast').hidden = true;
  if (!asking) {
    gate('Who are you?', msg || 'Tap your name.'); $('names').hidden = false; $('pin').hidden = true;
    $('names').replaceChildren(...names.map(n => el('button', { textContent: n, onclick: () => { asking = n; who(); } }))); return;
  }
  gate('Hi ' + asking, msg || 'Enter your PIN. First time here? Choose one now, 4 to 8 numbers, and remember it.'); $('pin').hidden = false; $('pinI').value = ''; $('pinI').focus();
}
$('pinBack').onclick = () => { asking = ''; who(); };
$('pin').onsubmit = async e => {
  e.preventDefault(); const n = asking, pin = $('pinI').value.trim(), b = $('pinB'); if (b.disabled) return;
  if (!/^\d{4,8}$/.test(pin)) return void ($('gP').textContent = 'Use 4 to 8 numbers.');
  b.disabled = true; $('gP').textContent = 'Checking...';
  const enter = () => late(root.collection('members').doc(uid).set({ name: n, pin }));
  try {
    try { await enter(); } catch (e) { if (e.code !== 'permission-denied') throw e; await late(root.collection('pins').doc(n).set({ pin })); await enter(); }
    await open(n);
  } catch (e) { who(e.code === 'permission-denied' ? `That PIN is wrong. Try again, or ask ${n === BOSS ? 'for a reset in Firebase' : BOSS + ' to reset it'}.` : "Couldn't connect. Check your internet and try again."); }
  b.disabled = false;
};
function open(n) {
  stop(); me = n; asking = ''; gate('Opening the leads', 'This takes a few seconds.'); $('pin').hidden = true;
  const slow = setTimeout(() => { if (!got.book || !got.state) gate('Still trying to connect', 'Check your internet. This opens by itself once it connects.'); }, 10000);
  const bad = e => { clearTimeout(slow); if (me !== n) return; if (e.code === 'permission-denied') { asking = n; who('Your PIN was changed or reset. Enter it again.'); } else note(e.code === 'resource-exhausted' ? 'The free daily limit is used up. It starts again tomorrow.' : 'The page lost its connection. Reload it to carry on.'); };
  const from = day(now() - KEEP * 864e5); // older days drop off, which keeps the free database free
  const since = Math.max(recall(from), Date.parse(from)); // changes are always stamped with the time, within 5 minutes
  const ID = firebase.firestore.FieldPath.documentId();
  // History is read once. After that only new changes are watched, so a phone never has to keep the whole history live.
  let live1 = null, ended = false;
  const follow1 = () => { ended = true; live1?.(); };
  const watch = t => { if (!ended) live1 = root.collection('state').where('at', '>=', t).onSnapshot(s => { if (s.metadata.fromCache) { if (s.empty) return; } else got.state = 1; for (const c of s.docChanges()) { if (c.type === 'removed') continue; const v = c.doc.data(); if (v.d >= from) state.set(c.doc.id, v); } remember(); draw(); }, bad); };
  if (now() - since < 6 * 36e5) watch(since);
  else (function first() { steady(() => root.collection('state').where('at', '>=', since).get({ source: 'server' })).then(s => { if (ended) return; let last = since; s.forEach(d => { const v = d.data(); if (v.d >= from) state.set(d.id, v); last = Math.max(last, v.at || 0); }); got.state = 1; remember(); draw(); watch(Math.min(last, now()) - 15 * 60e3); }).catch(e => { if (ended) return; if (['permission-denied', 'resource-exhausted'].includes(e?.code)) bad(e); else setTimeout(() => ended || first(), 3000); }); })();
  subs = [() => clearTimeout(slow),
    root.collection('book').where(ID, '>=', from).onSnapshot(s => {
      if (s.metadata.fromCache && s.empty) return; const seen = new Set(); book.clear();
      s.docs.sort((a, b) => a.id < b.id ? -1 : 1).forEach(d => (d.data().leads || []).forEach((l, k) => { const e = l.e.toLowerCase(); if (!seen.has(e)) { seen.add(e); book.set(l.id, { ...l, day: d.id, k }); } }));
      got.book = 1; draw();
    }, bad),
    follow1,
    root.collection('meta').doc('inbox').onSnapshot(s => { bcc = s.data()?.bcc || ''; if (document.activeElement !== $('bcc')) $('bcc').value = bcc; draw(); }, () => {})];
}

(async function start() {
  const h = location.hash.slice(1), code = /^[A-Za-z0-9]{24,}$/.test(h) ? h : mem.get('ely-code');
  if (!window.FIREBASE?.projectId) return gate('Almost ready', 'The team database is not connected yet.');
  if (!code) return gate('You need the team link', 'Ask Rem for the full link. It ends with a long code.');
  const slow = setTimeout(() => gate('Still trying to connect', 'Check your internet, then reload this page.'), 12000);
  try {
    firebase.initializeApp(window.FIREBASE); db = firebase.firestore(); const auth = firebase.auth();
    if (window.EMULATOR) { db.useEmulator('127.0.0.1', 8085); auth.useEmulator('http://127.0.0.1:9099', { disableWarnings: true }); }
    root = db.collection('teams').doc(code); await sync();
    await new Promise(ok => { const f = auth.onAuthStateChanged(u => { f(); ok(u); }); });
    uid = (auth.currentUser || (await auth.signInAnonymously()).user).uid;
    let begun = false;
    root.collection('meta').doc('team').onSnapshot(async s => {
      if (s.metadata.fromCache && !s.exists) return; clearTimeout(slow); names = s.data()?.names || []; got.meta = 1; mem.set('ely-code', code);
      if (me && !names.includes(me)) return who('Your name was removed from the team.');
      if (begun) return me ? draw() : asking || who(); begun = true;
      let m = null; try { m = (await root.collection('members').doc(uid).get()).data(); } catch {}
      if (m && names.includes(m.name)) open(m.name); else who();
    }, e => { clearTimeout(slow); if (e.code === 'permission-denied') { mem.set('ely-code', null); gate("This link doesn't work", 'Ask Rem for the newest team link.'); } else note('The page lost its connection. Reload it to carry on.'); });
  } catch (e) { clearTimeout(slow); console.warn(e?.code || e); gate("Couldn't connect", 'Check your internet, then reload this page.'); }
})();
