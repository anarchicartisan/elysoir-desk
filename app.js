'use strict';
const GOAL = 30, HOLD = 30 * 60e3, KEEP = 30, BOSS = 'Rem', HIST = 40, QUICK = 15e3;
const $ = i => document.getElementById(i);
const el = (t, p = {}, ...k) => { const e = document.createElement(t); for (const a in p) a in e ? e[a] = p[a] : e.setAttribute(a, p[a]); e.append(...k); return e; };
const mem = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };
const FIL = { free: 'To send', sent: 'Waiting', replied: 'Replied', closed: 'Closed', mine: 'Mine' };
const VERB = { doing: 'started', sent: 'sent', replied: 'got a reply from', no: 'closed (said no)', bounced: 'closed (bounced)', '': 'put back' };
const now = () => Math.round(Date.now() + off); // the server's clock, so a wrong phone clock can't break anything
const day = (t = now()) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const clock = t => new Date(t).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const when = t => !t ? 'before this page' : day(t) === day() ? clock(t) : new Date(t).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }) + ', ' + clock(t);
const size = n => !n ? '' : (n >= 1e6 ? n / 1e6 + 'M' : n / 1e3 + 'K') + '+ downloads';
const touch = matchMedia('(pointer:coarse)').matches;
let opens = {}; try { opens = JSON.parse(mem.get('ely-opens') || '{}'); } catch {}
let db, root, uid, me = null, names = [], bcc = '', off = 0, subs = [], keys = {}, asking = '', book = new Map(), state = new Map(), got = {}, tab = 'leads', fil = 'free', sel = null, busy = false, person = '', tt, drafts = {};
try { drafts = JSON.parse(mem.get('ely-drafts') || '{}'); } catch {}

const note = m => { $('note').hidden = !m; $('noteT').textContent = m || ''; };
const gate = (t, p) => { $('gate').hidden = false; $('desk').hidden = $('team').hidden = $('nav').hidden = $('goal').hidden = true; $('gT').textContent = t; $('gP').textContent = p; $('names').hidden = true; };
function toast(m, undo) { clearTimeout(tt); $('toast').hidden = false; $('toast').firstChild.textContent = m; const b = $('toast').lastChild; b.hidden = !undo; b.onclick = () => { $('toast').hidden = true; undo(); }; tt = setTimeout(() => $('toast').hidden = true, 8000); }
async function copy(t, m) { try { await navigator.clipboard.writeText(t); toast(m + ' copied'); } catch { toast('Copy was blocked. Press and hold the text to copy it.'); } }

// state: one record per lead, {st, by, at, m, d, h: [{st, by, at}]}
const S = l => { const s = state.get(l.id) || {}; return s.st === 'doing' && now() - s.at > HOLD ? { ...s, st: '' } : s; };
const mineNow = () => all().find(l => { const s = S(l); return s.st === 'doing' && s.by === me; });
const all = () => [...book.values()].filter(l => l.day <= day()).sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : a.k - b.k);
const group = s => !s.st || s.st === 'doing' ? 'free' : s.st === 'no' || s.st === 'bounced' ? 'closed' : s.st;
const sentAt = s => s.sa || 0;
const live = s => !!s.st && s.st !== 'doing';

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
    if (!x.undo && (st === 'doing' || (st === 'sent' && !x.fix)) && (held || live(s))) throw new Taken(s.by || '');
    const o = x.undo, own = !o && (st === 'doing' || (st === 'sent' && !x.fix));
    const rec = { st, d: l.day, at: t, by: own ? me : o?.by || s.by || me, sa: o ? o.sa || 0 : own ? (st === 'sent' && !x.old ? t : 0) : s.sa || 0, m: x.m ?? (o ? o.m || '' : own ? '' : s.m || ''), op: o ? o.op || 0 : st === 'doing' ? 0 : s.op || (own && opens[l.id]) || 0 };
    rec.h = [...(s.h || []).slice(1 - HIST), { st, by: me, at: t, ...(o || x.fix || x.old ? { fix: 1 } : {}) }];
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
function show(l) { sel = l.id; tab = 'leads'; if (innerWidth < 821) scrollTo(0, 0); }
const mark = (l, st) => run(async () => {
  const old = state.get(l.id) || {}, text = drafts[l.id], first = st === 'sent' && !live(old), seen = old.at || 0;
  // A lead you were still writing may have been renewed by "opened", so only check the owner for the first send.
  const rec = await change(l, st, first ? { m: text && text !== l.m1 ? text.slice(0, 5000) : '' } : { seen, fix: live(old) && st === 'sent' });
  sel = first ? null : l.id;
  const n = mine(me).today + (first && state.get(l.id)?.at !== rec.at ? 1 : 0);
  toast(first ? (n && n % 15 === 0 ? `That is ${n} today from you. Switch to another Gmail, or stop here.` : `${l.c} sent. That is ${n} from you today.`) : st === '' ? `${l.c} is free for anyone again` : `${l.c}: ${st === 'no' ? 'said no' : st}`,
    () => run(async () => { await change(l, live(old) ? old.st : 'doing', { seen: rec.at, undo: live(old) ? old : { ...old, by: me } }); sel = l.id; if (first && rec.m) drafts[l.id] = rec.m; keys.card = ''; }));
  if (first) { delete drafts[l.id]; mem.set('ely-drafts', JSON.stringify(drafts)); }
});
function mine(p) {
  const t = day(), r = { today: 0, week: {}, replies: 0, last: 0, total: 0, quick: 0 };
  for (const l of book.values()) { const s = S(l); if (!live(s) || s.by !== p) continue; const a = sentAt(s); r.total++; if (s.st === 'replied') r.replies++; if (!a) continue; if (!s.op || a - s.op < QUICK) r.quick++; const d = day(a); r.week[d] = (r.week[d] || 0) + 1; if (d === t) r.today++; r.last = Math.max(r.last, a); }
  return r;
}

const pic = (src, name, alt, txt) => el('div', { className: 'pic' }, el('img', { src, alt }), el('div', {}, el('p', { textContent: txt }), el('a', { className: 'btn', href: src, download: name, textContent: 'Save picture' })));
function card(l) {
  const box = $('lead');
  if (!l) {
    const left = all().filter(x => !S(x).st).length, k = 'none' + busy + !!left; if (keys.card === k) return; keys.card = k;
    box.replaceChildren(el('div', { className: 'empty' }, el('h3', { textContent: left ? 'Ready for the next one?' : 'All sent for now' }), el('p', { textContent: left ? 'Tap the button and a lead is yours. Nobody else can take it while you write.' : 'New leads arrive tomorrow. Check the replies while you wait.' }), left ? el('button', { className: 'main big', textContent: 'Get my next lead', disabled: busy, onclick: next }) : ''));
    return;
  }
  const s = S(l), k = [l.id, s.st, s.by, s.at, (s.h || []).length, busy, me, !!opens[l.id], bcc].join('|');
  if (keys.card === k) return;
  const typing = document.activeElement?.id === 'msg' ? [document.activeElement.selectionStart, document.activeElement.selectionEnd, document.activeElement.scrollTop] : null;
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
    P.push(el('p', { textContent: did ? `Yours until ${clock(s.at + HOLD)}. Send it, then come back and mark it as sent.` : `Yours until ${clock(s.at + HOLD)}. Open the email first. Then you can mark it as sent.` }), el('div', { className: 'row' }, ...two, el('button', { textContent: 'Mark as sent', className: did ? 'on' : '', disabled: busy || !did, onclick: () => mark(l, 'sent') })),
      pic('first.jpg', 'elysoir-still.jpg', 'An Elysoir still: a tired man asleep at his desk at 4 am', 'Add this picture. The email mentions it.'), f('To', l.e, 'Email address'), ...(bcc ? [f('Bcc, so Rem has a copy', bcc, 'Bcc address')] : []), f('Subject', l.s, 'Subject'),
      el('div', {}, el('label', { htmlFor: 'msg', textContent: 'Message. You can edit it, and the team sees what you sent.' }), ta), el('div', { className: 'row' }, el('button', { textContent: 'Copy message', onclick: () => { copy(ta.value, 'Message'); opened(l); } }), B('', 'Give it back')));
  } else if (!s.st) {
    P.push(el('button', { className: 'main big', textContent: 'Take this lead', disabled: busy, onclick: () => run(() => change(l, 'doing')) }), f('To', l.e, 'Email address'), f('Subject', l.s, 'Subject'), el('div', { className: 'msg', textContent: l.m1 }));
  } else if (s.st === 'doing') {
    P.push(el('p', { className: 'say', textContent: `${s.by} is writing to them now, since ${clock(s.at)}. Pick another one.` }), el('button', { className: 'main big', textContent: 'Get my next lead', disabled: busy, onclick: next }));
  } else {
    const a = sentAt(s);
    P.push(el('p', { className: 'say', textContent: `${s.by} sent this${a ? ' on ' + when(a) : ' before this page'}.${s.st === 'no' ? " They said no, so nobody should email them again." : s.st === 'bounced' ? ' The address did not work.' : s.st === 'replied' ? ` They answered. ${s.by} should reply in the same email thread.` : ''}`.replace('on ' + clock(a), 'at ' + clock(a)) }));
    if (s.st === 'sent') P.push(el('div', { className: 'row' }, B('replied', 'They replied', 'main'), B('no', 'They said no'), B('bounced', 'It bounced'), B('', 'Not sent after all')));
    if (s.st === 'replied') P.push(el('span', { className: 'lab', textContent: 'Reply to send, with both pictures' }), el('div', { className: 'msg', textContent: l.m2 }), el('div', { className: 'row' }, el('button', { className: 'main', textContent: 'Copy reply', onclick: () => copy(l.m2, 'Reply') }), B('no', 'They said no'), B('sent', 'Undo replied')), pic('process.jpg', 'elysoir-process.jpg', 'Four stages of an Elysoir scene, from sketch to finished frame', 'How we make it.'), pic('finished.jpg', 'elysoir-finished.jpg', 'A finished Elysoir frame', 'A finished frame.'));
    if (group(s) === 'closed') P.push(el('div', { className: 'row' }, B('sent', 'That was a mistake')));
    P.push(f('To', l.e, 'Email address'), el('span', { className: 'lab', textContent: 'What was sent' }), el('div', { className: 'msg', textContent: text }));
  }
  const h = (s.h || []).filter(x => !x.fix);
  if (h.length) P.push(el('div', {}, el('span', { className: 'lab', textContent: 'History' }), ...h.slice(-6).reverse().map(x => el('div', { textContent: `${x.by} ${VERB[x.st].replace(' from', '')}, ${when(x.at)}` }))));
  box.replaceChildren(el('div', { className: 'top' }, el('h2', { textContent: l.c }), el('p', { textContent: [l.t, l.co, size(l.z)].filter(Boolean).join(' · ') })), el('div', { className: 'in' }, ...P));
  if (typing && $('msg')) { const t = $('msg'); t.focus({ preventScroll: true }); t.setSelectionRange(typing[0], typing[1]); t.scrollTop = typing[2]; }
}
function rowOf(l, right) { const s = S(l), b = el('button', { className: s.st || '', onclick: () => { show(l); draw(); } }, el('span', {}, l.c, el('small', { textContent: [l.t, size(l.z)].filter(Boolean).join(' · ') })), el('i', { textContent: right })); return b; }
function draw() {
  if (!got.book || !got.state || !got.meta) return;
  $('gate').hidden = true; $('nav').hidden = $('goal').hidden = false; $('meB').textContent = me; $('meB').setAttribute('aria-label', 'You are ' + me + '. Switch person');
  $('tLeads').className = tab === 'leads' ? 'on' : ''; $('tTeam').className = tab === 'team' ? 'on' : ''; $('desk').hidden = tab !== 'leads'; $('team').hidden = tab !== 'team';
  const A = all(), sum = names.reduce((n, p) => n + mine(p).today, 0);
  $('goalT').replaceChildren(el('b', { textContent: sum + ' of ' + GOAL }), ' sent today by the team, ', el('b', { textContent: mine(me).today }), ' by you'); $('goalB').style.width = Math.min(100, sum / GOAL * 100) + '%';
  $('next').disabled = busy;
  const q = $('q').value.trim().toLowerCase(), inF = (l, k) => { const s = S(l); return k === 'mine' ? !!s.st && s.by === (person || me) : group(s) === k; };
  const hit = A.filter(l => q ? [l.c, l.t, l.co, l.e, S(l).by].join(' ').toLowerCase().includes(q) : inF(l, fil));
  if (fil !== 'free' && !q) hit.sort((a, b) => sentAt(S(b)) - sentAt(S(a)));
  $('chips').replaceChildren(...Object.entries(FIL).map(([k, t]) => el('button', { textContent: (k === 'mine' && person && person !== me ? person : t) + ' ' + A.filter(l => inF(l, k)).length, className: k === fil && !q ? 'on' : '', onclick: () => { fil = k; if (k === 'mine') person = ''; $('q').value = ''; draw(); } })));
  const held = mineNow();
  card(A.find(l => l.id === sel) || held);
  const lk = JSON.stringify([sel, q, fil, person, day(), hit.slice(0, 200).map(l => { const s = S(l); return [l.id, s.st, s.by, s.at]; })]), top = $('list').scrollTop;
  if (keys.list !== lk) keys.list = lk, $('list').replaceChildren(...(hit.length ? hit.slice(0, 200).map(l => { const s = S(l), b = rowOf(l, !s.st ? '' : s.st === 'doing' ? s.by + ' is writing' : s.by + (sentAt(s) ? ', ' + when(sentAt(s)) : '')); b.setAttribute('aria-current', l.id === sel); return el('li', {}, b); }) : [el('li', { className: 'empty', textContent: q ? 'Nothing matches that.' : 'None in this group.' })])), $('list').scrollTop = top;
  if (tab === 'team') team(A);
  document.querySelectorAll('.boss').forEach(e => e.hidden = me !== BOSS);
}
function team(A) {
  const days = [...Array(7)].map((_, i) => now() - (6 - i) * 864e5);
  $('ppl').replaceChildren(...names.map(p => {
    const r = mine(p), w = A.find(l => { const s = S(l); return s.st === 'doing' && s.by === p; });
    return el('div', { className: 'per' }, el('div', { className: 'hd' }, el('div', {}, el('h3', { textContent: p }), el('p', { textContent: w ? 'Writing to ' + w.c + ' now' : r.last ? 'Last sent ' + when(r.last) : 'Nothing sent yet' })), el('div', { className: 'n', textContent: r.today, title: 'Sent today' })),
      el('div', { className: 'wk' }, ...days.map((d, i) => el('span', { className: i === 6 ? 't' : '' }, i === 6 ? 'Today' : new Date(d).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'Asia/Kolkata' }), el('b', { textContent: r.week[day(d)] || 0 })))),
      el('p', {}, el('b', { textContent: r.replies + (r.replies === 1 ? ' reply' : ' replies') }), ` from ${r.total} sent`), r.quick ? el('p', { className: 'warn', textContent: `${r.quick} marked as sent within 15 seconds of opening. Worth a look in the proof inbox.` }) : '', me === BOSS && p !== BOSS ? el('button', { textContent: 'Reset ' + p + "'s PIN", disabled: busy, onclick: () => run(async () => { await late(root.collection('pins').doc(p).delete()); toast(p + ' can choose a new PIN now'); }) }) : '', el('button', { textContent: 'See what ' + p + ' sent', onclick: () => { person = p; fil = 'mine'; $('q').value = ''; sel = null; go('leads'); if (innerWidth < 821) $('chips').scrollIntoView(); } }));
  }));
  const F = A.flatMap(l => (S(l).h || []).filter((x, i, h) => !x.fix && x.st !== 'doing' && !h[i + 1]?.fix).map(x => ({ ...x, l }))).sort((a, b) => b.at - a.at).slice(0, 40);
  $('feed').replaceChildren(...(F.length ? F.map(x => el('li', {}, el('button', { onclick: () => { show(x.l); draw(); } }, el('span', {}, `${x.by} ${VERB[x.st]} ${x.l.c}`), el('i', { textContent: when(x.at) })))) : [el('li', { className: 'empty', textContent: 'Nothing yet. The first email sent shows up here.' })]));
  $('dBtn').disabled = busy;
}
function go(t) { tab = t; draw(); scrollTo(0, 0); }
$('tLeads').onclick = () => go('leads'); $('tTeam').onclick = () => go('team'); $('next').onclick = next; $('q').oninput = draw;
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

const stop = () => { subs.forEach(f => f()); subs = []; got = { meta: got.meta }; book.clear(); state.clear(); keys = {}; };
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
  const ID = firebase.firestore.FieldPath.documentId();
  subs = [() => clearTimeout(slow),
    root.collection('book').where(ID, '>=', from).onSnapshot(s => {
      if (s.metadata.fromCache && s.empty) return; const seen = new Set(); book.clear();
      s.docs.sort((a, b) => a.id < b.id ? -1 : 1).forEach(d => (d.data().leads || []).forEach((l, k) => { const e = l.e.toLowerCase(); if (!seen.has(e)) { seen.add(e); book.set(l.id, { ...l, day: d.id, k }); } }));
      got.book = 1; draw();
    }, bad),
    root.collection('state').where('d', '>=', from).onSnapshot(s => { if (s.metadata.fromCache && s.empty) return; state.clear(); s.forEach(d => state.set(d.id, d.data())); got.state = 1; draw(); }, bad),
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
