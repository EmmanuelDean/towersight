// Vercel serverless API for TowerSight. Stateless: the sensor simulator is a pure function of time,
// so every function instance returns the same network state. Same endpoints as server/index.js.
import crypto from 'node:crypto';
import { createSites, PR } from '../server/sim.js';

const SECRET = process.env.TS_SECRET || 'unsafe-dev-secret', TZ = 'Africa/Lusaka', STEP = 3000;
const PW = ['Grid', 'Solar', 'Generator', 'Battery'];
const hs = (pw, salt) => crypto.scryptSync(pw, salt, 32);
const USERS = [['admin@towersight.ai', 'Tower@2026', 'Administrator'], ['noc@towersight.ai', 'Noc@2026', 'NOC Operator'], ['exec@towersight.ai', 'Exec@2026', 'Executive'], ['airtel@operators.zm', 'Airtel@2026', 'Tenant: Airtel', 'Airtel']]
  .map(([email, pw, role, tenant]) => ({ email, role, tenant, key: hs(pw, 'ts-' + email) }));
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const mac = (b) => crypto.createHmac('sha256', SECRET).update(b).digest('base64url');
const sign = (u) => { const b = b64({ sub: u.email, role: u.role, tenant: u.tenant, exp: Date.now() + 12 * 3600e3 }); return b + '.' + mac(b); };
const auth = (tok) => { try { const [b, sg] = (tok || '').split('.'); if (!sg || sg !== mac(b)) return null; const p = JSON.parse(Buffer.from(b, 'base64url')); return p.exp > Date.now() ? p : null; } catch { return null; } };

// ---------- deterministic simulator ----------
const base = createSites();
const h = (i, k) => { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
const cache = new Map();
function at(k) {
  if (cache.has(k)) return cache.get(k);
  const l = base.map((b, i) => {
    const r = h(i, Math.floor(k / 40)), status = r < .7 ? 'online' : r < .85 ? 'degraded' : 'offline';
    const power = PW[Math.floor(h(i + 500, Math.floor(k / 25)) * 4)];
    let fuel = 100 - ((i * 7.3 + k * .09) % 80);
    const p = (k + i * 5) % 60, thief = (i === 4 || i === 21) && p >= 8 && p < 30;
    if (thief) fuel -= 7;
    const temp = 28 + 8 * Math.sin(k / 50 + i) + (h(i + 300, Math.floor(k / 90)) < .04 ? 12 : 0);
    return { id: b.id, prov: b.prov, dist: b.dist, lat: b.lat, lon: b.lon, tenants: b.tenants, gridH: b.gridH, up: b.up, status, power,
      fuel: Math.max(3, fuel), batt: Math.max(5, Math.min(100, 50 + 45 * Math.sin(k / 30 + i))), temp,
      theft: thief, theftDrop: thief ? 55 + (i * 3) % 40 : undefined, theftRisk: thief ? 85 + (i % 10) : undefined };
  });
  cache.set(k, l); if (cache.size > 400) cache.delete(cache.keys().next().value); return l;
}
const tk = () => Math.floor(Date.now() / STEP);
const health = (l) => Math.round(l.reduce((a, t) => a + (t.status === 'online' ? 1 : t.status === 'degraded' ? .5 : 0), 0) / l.length * 1000) / 10;
const hhmm = (k) => new Date(k * STEP).toLocaleTimeString('en-GB', { timeZone: TZ });
function alertsAt(k) {   // events detected in the last ~6 minutes
  const out = [];
  for (let j = k - 120; j <= k; j++) { const a = at(j), b = at(j - 1);
    a.forEach((t, i) => { const p = b[i], ev = (type, m, sev) => out.push({ id: `${i}_${type}_${j}`, site: t.id, m, sev, time: hhmm(j), ts: j * STEP, ack: false });
      if (t.status === 'offline' && p.status !== 'offline') ev('off', 'Site off-air', 'critical');
      if (t.power !== p.power && i % 5 === 0) ev('pw', 'Power source switched to ' + t.power, 'low');
      if (t.fuel < 20 && p.fuel >= 20) ev('fl', 'Fuel level below 20% threshold', 'high');
      if (t.temp > 40 && p.temp <= 40) ev('tp', 'Shelter temperature above 40°C', 'high');
      if (t.theft && !p.theft) ev('th', `Possible fuel theft: ${t.theftDrop} L lost with no generator runtime`, 'critical'); }); }
  return out.sort((x, y) => y.ts - x.ts);
}
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((c) => c.split('=')));
const mine = (me, l) => (me && me.tenant ? l.filter((t) => t.tenants.includes(me.tenant)) : l);
function snapshot(me, acks) {
  const k = tk(), l = at(k), mm = mine(me, l), ids = new Set(mm.map((t) => t.id));
  const hist = []; for (let j = k - 29; j <= k; j++) hist.push(health(at(j)));
  const al = alertsAt(k).filter((a) => ids.has(a.site)).slice(0, 50).map((a) => ({ ...a, ack: acks.has(a.id) }));
  return { sites: mm, alerts: al, hist };
}
// ---------- planner + assistant (same logic as the local server) ----------
const dd = (c, n) => Math.hypot(c[0] - n.lon, c[1] - n.lat);
function planner(me) {
  const rows = mine(me, at(tk())).map((t) => { const out = Math.min(12, 24 - t.gridH), bk = t.batt / 100 * 4 + t.fuel / 100 * 18, gap = out - bk;
    return { id: t.id, prov: t.prov, dist: t.dist, lat: t.lat, lon: t.lon, fuel: t.fuel, batt: t.batt, outage: +out.toFixed(1), backup: +bk.toFixed(1), gap: +gap.toFixed(1), action: t.fuel < 40 ? 'Refuel' : 'Add battery or solar' }; }).filter((r) => r.gap > 0).sort((a, b) => b.gap - a.gap);
  const by = {}; rows.filter((r) => r.action === 'Refuel').forEach((r) => (by[r.prov] ||= []).push(r));
  const routes = Object.entries(by).map(([prov, l]) => { let cur = [PR[prov][0], PR[prov][1]], km = 0; const order = [], left = [...l];
    while (left.length) { left.sort((a, b) => dd(cur, a) - dd(cur, b)); const n = left.shift(); km += dd(cur, n) * 111; cur = [n.lon, n.lat]; order.push({ id: n.id, dist: n.dist, litres: Math.round((70 - n.fuel) / 100 * 1000) }); }
    return { prov, km: Math.round(km), stops: order, litres: order.reduce((a, x) => a + x.litres, 0) }; });
  return { total: rows.length, atRisk: rows.slice(0, 15), routes };
}
async function ask(q, me) {
  const l = mine(me, at(tk())), pl = planner(me), th = l.filter((t) => t.theft), off = l.filter((t) => t.status === 'offline'), low = [...l].sort((a, b) => a.fuel - b.fuel).slice(0, 5), br = l.filter((t) => t.up < 99.5);
  const ctx = `Sites: ${l.length}; online ${l.filter((t) => t.status === 'online').length}, degraded ${l.filter((t) => t.status === 'degraded').length}, offline ${off.length}.\nOffline: ${off.slice(0, 10).map((t) => t.id + ' (' + t.dist + ')').join(', ') || 'none'}.\nFuel-theft flags: ${th.map((t) => t.id + ' ~' + t.theftDrop + ' L').join(', ') || 'none'}.\nLowest fuel: ${low.map((t) => t.id + ' ' + t.fuel.toFixed(0) + '%').join(', ')}.\nBelow 99.5% SLA: ${br.length} sites; worst: ${[...br].sort((a, b) => a.up - b.up).slice(0, 5).map((t) => t.id + ' ' + t.up.toFixed(2) + '%').join(', ')}.\nLoad-shedding risk: ${pl.total} sites with backup shorter than expected outage; top: ${pl.atRisk.slice(0, 6).map((r) => r.id + ' short by ' + r.gap + ' h (' + r.action + ')').join('; ')}.\nRefuel routes: ${pl.routes.map((r) => r.prov + ': ' + r.stops.length + ' stops, ' + r.litres + ' L, ' + r.km + ' km').join('; ') || 'none'}.`;
  if (process.env.ANTHROPIC_API_KEY) { try { const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6', max_tokens: 600, system: 'You are the TowerSight assistant for telecom tower operations staff in Zambia. Answer only from the DATA given, concisely, with site IDs and a recommended next step. If the data does not answer the question, say so.', messages: [{ role: 'user', content: `DATA:\n${ctx}\n\nQUESTION: ${q}` }] }) });
      const j = await r.json(); if (j.content) return { answer: j.content.map((c) => c.text || '').join(''), source: 'ai' }; } catch {} }
  const s = q.toLowerCase(); let a;
  if (/theft|steal|siphon/.test(s)) a = th.length ? `Fuel-theft flags: ${th.map((t) => `${t.id} (about ${t.theftDrop} L lost with no generator runtime)`).join('; ')}. Next step: dispatch an engineer and review CCTV.` : 'No fuel-theft flags right now.';
  else if (/offline|off-air|down/.test(s)) a = `${off.length} sites are offline: ${off.slice(0, 8).map((t) => t.id + ' (' + t.dist + ')').join(', ')}.`;
  else if (/risk|outage|load|tonight|shed|battery/.test(s)) a = `${pl.total} sites have less backup than the expected outage. Most exposed: ${pl.atRisk.slice(0, 5).map((r) => `${r.id} (short by ${r.gap} h, ${r.action.toLowerCase()})`).join('; ')}.`;
  else if (/refuel|truck|route|diesel/.test(s)) a = pl.routes.length ? pl.routes.map((r) => `${r.prov}: ${r.stops.length} stops, ${r.litres} L, about ${r.km} km`).join('. ') + '.' : 'No refuel runs needed right now.';
  else if (/sla|penalt|uptime/.test(s)) a = `${br.length} sites are below the 99.5% SLA target. Worst: ${[...br].sort((a, b) => a.up - b.up).slice(0, 4).map((t) => t.id + ' ' + t.up.toFixed(2) + '%').join(', ')}.`;
  else a = ctx.split('\n').slice(0, 3).join(' ');
  return { answer: a, source: 'built-in' };
}
// ---------- http ----------
const json = (res, code, o) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
const readBody = (req) => new Promise((ok) => { if (req.body && typeof req.body === 'object') return ok(req.body); let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => { try { ok(JSON.parse(d || '{}')); } catch { ok({}); } }); });
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  const u = new URL(req.url, 'http://x'), path = u.pathname.replace(/\/+$/, ''), tok = (req.headers.authorization || '').replace('Bearer ', '') || u.searchParams.get('token'), me = auth(tok);
  const acks = new Set((cookies(req).acks || '').split('.').filter(Boolean));
  if (path === '/api/login' && req.method === 'POST') { const b = await readBody(req), em = String(b.email || '').toLowerCase(), usr = USERS.find((x) => x.email === em);
    const ok = usr && crypto.timingSafeEqual(usr.key, hs(String(b.password || ''), 'ts-' + em)); if (!ok) return json(res, 401, { error: 'Incorrect email or password' });
    return json(res, 200, { token: sign(usr), user: { email: usr.email, role: usr.role } }); }
  if (path === '/api/ingest') return json(res, 501, { error: 'Hosted version uses the built-in simulator; run the full server locally to accept device uploads.' });
  if (path === '/api/health') return json(res, 200, { ok: true, tick: tk() });
  if (!path.startsWith('/api/')) return json(res, 404, { error: 'Not found' });
  if (!me) return json(res, 401, { error: 'Sign in required' });
  if (path === '/api/state') return json(res, 200, snapshot(me, acks));
  if (path === '/api/planner') return json(res, 200, planner(me));
  if (path === '/api/ask' && req.method === 'POST') { const b = await readBody(req); return json(res, 200, await ask(String(b.question || '').slice(0, 300), me)); }
  const m = path.match(/^\/api\/alerts\/(\w+)\/ack$/);
  if (m && req.method === 'POST') { acks.add(m[1]); const v = [...acks].slice(-60).join('.'); res.setHeader('Set-Cookie', `acks=${v}; Path=/; Max-Age=86400; HttpOnly; Secure; SameSite=Lax`); return json(res, 200, { ok: true }); }
  if (path === '/api/report.csv') { const rows = ['site,province,district,uptime_30d_pct,sla_target_pct,status,breach'].concat([...mine(me, at(tk()))].sort((a, b) => a.up - b.up).map((t) => [t.id, t.prov, t.dist, t.up.toFixed(2), 99.5, t.status, t.up < 99.5 ? 'YES' : 'no'].join(',')));
    res.statusCode = 200; res.setHeader('Content-Type', 'text/csv'); res.setHeader('Content-Disposition', 'attachment; filename=sla-compliance-report.csv'); return res.end(rows.join('\n')); }
  if (path === '/api/stream') {   // streams for ~20 s; the browser reconnects automatically
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive' }); res.write('retry: 1000\n\n');
    const send = () => res.write(`event: state\ndata: ${JSON.stringify(snapshot(me, acks))}\n\n`); send();
    let n = 0; const iv = setInterval(() => { if (++n >= 6 || res.writableEnded) { clearInterval(iv); res.end(); } else send(); }, STEP); req.on('close', () => clearInterval(iv)); return; }
  return json(res, 404, { error: 'Not found' });
}
