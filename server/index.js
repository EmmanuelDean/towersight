import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import os from 'node:os'; import { fileURLToPath } from 'node:url';
import { createSites, startSimulator, PR } from './sim.js';
try { fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../.env'), 'utf8').split(/\r?\n/).forEach((l) => { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; }); } catch {}
const here = path.dirname(fileURLToPath(import.meta.url)), DIST = path.join(here, '../dist'), DBF = path.join(here, '../data/db.json');
const PORT = process.env.PORT || 3000, DEVKEY = process.env.DEVICE_KEY || 'tower-gw-key-2026';
// ---------- storage (JSON file; swap for PostgreSQL/TimescaleDB in production) ----------
let db = fs.existsSync(DBF) ? JSON.parse(fs.readFileSync(DBF, 'utf8')) : {};
const hash = (pw, salt = crypto.randomBytes(8).toString('hex')) => salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
const verify = (pw, h) => { const [s] = h.split(':'); return crypto.timingSafeEqual(Buffer.from(hash(pw, s)), Buffer.from(h)); };
db.secret ||= crypto.randomBytes(32).toString('hex');
db.users ||= [['admin@towersight.ai', 'Tower@2026', 'Administrator'], ['noc@towersight.ai', 'Noc@2026', 'NOC Operator'], ['exec@towersight.ai', 'Exec@2026', 'Executive'], ['airtel@operators.zm', 'Airtel@2026', 'Tenant: Airtel', 'Airtel']].map(([email, pw, role, tenant]) => ({ email, role, tenant, pw: hash(pw) }));
db.alerts ||= [];
const save = () => { fs.mkdirSync(path.dirname(DBF), { recursive: true }); fs.writeFileSync(DBF, JSON.stringify(db)); };
// ---------- auth (HMAC-signed tokens) ----------
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sign = (u) => { const b = b64({ sub: u.email, role: u.role, tenant: u.tenant, exp: Date.now() + 12 * 3600e3 }); return b + '.' + crypto.createHmac('sha256', db.secret).update(b).digest('base64url'); };
const auth = (tok) => { try { const [b, sg] = (tok || '').split('.'); if (sg !== crypto.createHmac('sha256', db.secret).update(b).digest('base64url')) return null; const p = JSON.parse(Buffer.from(b, 'base64url')); return p.exp > Date.now() ? p : null; } catch { return null; } };
// ---------- platform state + rules engine ----------
const sites = createSites(), byId = Object.fromEntries(sites.map((t) => [t.id, t])), hist = [], clients = new Set(); let tickN = 0;
const addAlert = (t, m, sev) => { const a = { id: crypto.randomUUID().slice(0, 8), site: t.id, m, sev, time: new Date().toLocaleTimeString('en-GB'), ts: Date.now(), ack: false }; db.alerts.unshift(a); db.alerts.length = Math.min(db.alerts.length, 200); return a; };
function ingest(r) {
  const t = byId[r.id]; if (!t) return;
  if (r.status && r.status !== t.status) { t.status = r.status; if (t.status === 'offline') addAlert(t, 'Site off-air', 'critical'); else t.up = Math.min(99.99, t.up); }
  if (t.status === 'offline') t.up = Math.max(90, t.up - .002);
  if (r.power && r.power !== t.power) { t.power = r.power; addAlert(t, 'Power source switched to ' + t.power, 'low'); }
  t.fh.push(r.fuel); if (t.fh.length > 8) t.fh.shift();
  const drop = t.fh[0] - r.fuel;                       // anomaly rule: sharp fuel loss while generator is not running
  if (t.power !== 'Generator' && t.fh.length >= 4 && drop > 5 && !t.theft) { t.theft = true; t.theftDrop = Math.round(drop * 8.5); t.theftRisk = Math.min(98, 70 + Math.round(drop * 3)); addAlert(t, `Possible fuel theft: ${t.theftDrop} L lost with no generator runtime`, 'critical'); }
  if (t.theft && r.fuel > t.fuel + 1) t.theft = false;
  if (r.fuel < 20 && !t.lowF) { t.lowF = 1; addAlert(t, 'Fuel level below 20% threshold', 'high'); } else if (r.fuel > 25) t.lowF = 0;
  if (r.temp > 40 && !t.hot) { t.hot = 1; addAlert(t, 'Shelter temperature above 40°C', 'high'); } else if (r.temp < 38) t.hot = 0;
  Object.assign(t, { fuel: r.fuel, batt: r.batt ?? t.batt, temp: r.temp ?? t.temp, gridH: r.gridH ?? t.gridH });
}
const health = () => Math.round(sites.reduce((a, t) => a + (t.status === 'online' ? 1 : t.status === 'degraded' ? .5 : 0), 0) / sites.length * 1000) / 10;
const pub = (t) => { const { fh, lowF, hot, ...o } = t; return o; };
const mine = (me) => (me && me.tenant ? sites.filter((t) => t.tenants.includes(me.tenant)) : sites);
const snapshot = (me) => { const l = mine(me), ids = new Set(l.map((t) => t.id)); return { sites: l.map(pub), alerts: db.alerts.filter((a) => ids.has(a.site)).slice(0, 50), hist }; };
const PRC = (p) => [PR[p][0], PR[p][1]], dd = (c, n) => Math.hypot(c[0] - n.lon, c[1] - n.lat);
function planner(me) {   // load-shedding risk: expected outage vs. backup hours (battery ~4 h at 100%, diesel ~18 h at 100%)
  const rows = mine(me).map((t) => { const out = Math.min(12, 24 - t.gridH), bk = t.batt / 100 * 4 + t.fuel / 100 * 18, gap = out - bk;
    return { id: t.id, prov: t.prov, dist: t.dist, lat: t.lat, lon: t.lon, fuel: t.fuel, batt: t.batt, outage: +out.toFixed(1), backup: +bk.toFixed(1), gap: +gap.toFixed(1), action: t.fuel < 40 ? 'Refuel' : 'Add battery or solar' }; }).filter((r) => r.gap > 0).sort((a, b) => b.gap - a.gap);
  const by = {}; rows.filter((r) => r.action === 'Refuel').forEach((r) => (by[r.prov] ||= []).push(r));
  const routes = Object.entries(by).map(([prov, l]) => { let cur = PRC(prov), km = 0; const order = [], left = [...l];
    while (left.length) { left.sort((a, b) => dd(cur, a) - dd(cur, b)); const n = left.shift(); km += dd(cur, n) * 111; cur = [n.lon, n.lat]; order.push({ id: n.id, dist: n.dist, litres: Math.round((70 - n.fuel) / 100 * 1000) }); }
    return { prov, km: Math.round(km), stops: order, litres: order.reduce((a, x) => a + x.litres, 0) }; });
  return { total: rows.length, atRisk: rows.slice(0, 15), routes };
}
async function ask(q, me) {
  const l = mine(me), pl = planner(me), th = l.filter((t) => t.theft), off = l.filter((t) => t.status === 'offline'), low = [...l].sort((a, b) => a.fuel - b.fuel).slice(0, 5), br = l.filter((t) => t.up < 99.5);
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
  else a = ctx.replace(/\\n/g, ' ').split('\n').slice(0, 3).join(' ');
  return { answer: a, source: 'built-in' };
}
for (let i = 0; i < 30; i++) hist.push(health());
// seed a few starter alerts so a fresh install is not empty
if (!db.alerts.length) [[2, 'Fuel level below 20% threshold', 'high'], [9, 'Site off-air', 'critical'], [14, 'Grid outage - switched to battery', 'medium'], [30, 'Shelter temperature above 40°C', 'high']].forEach(([i, m, s]) => addAlert(sites[i], m, s));
startSimulator(sites, (r) => ingest(r), 3000);
setInterval(() => { hist.push(health()); if (hist.length > 30) hist.shift(); tickN++; clients.forEach((c) => c.res.write(`event: state\ndata: ${JSON.stringify(snapshot(c.me))}\n\n`)); if (tickN % 10 === 0) save(); }, 3000);
// ---------- http ----------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const body = (req) => new Promise((ok) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => { try { ok(JSON.parse(d || '{}')); } catch { ok({}); } }); });
http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Device-Key'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const u = new URL(req.url, 'http://x'), tok = (req.headers.authorization || '').replace('Bearer ', '') || u.searchParams.get('token'), me = auth(tok);
  if (u.pathname === '/api/login' && req.method === 'POST') { const b = await body(req), usr = db.users.find((x) => x.email === String(b.email || '').toLowerCase()); if (!usr || !verify(String(b.password || ''), usr.pw)) return json(res, 401, { error: 'Incorrect email or password' }); return json(res, 200, { token: sign(usr), user: { email: usr.email, role: usr.role } }); }
  if (u.pathname === '/api/ingest' && req.method === 'POST') { if (req.headers['x-device-key'] !== DEVKEY) return json(res, 401, { error: 'Bad device key' }); const b = await body(req); (Array.isArray(b) ? b : [b]).forEach(ingest); return json(res, 200, { ok: true }); }
  if (u.pathname.startsWith('/api/')) {
    if (!me) return json(res, 401, { error: 'Sign in required' });
    if (u.pathname === '/api/state') return json(res, 200, snapshot(me));
    if (u.pathname === '/api/planner') return json(res, 200, planner(me));
    if (u.pathname === '/api/ask' && req.method === 'POST') { const b = await body(req); return json(res, 200, await ask(String(b.question || '').slice(0, 300), me)); }
    if (u.pathname === '/api/stream') { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' }); res.write(`event: state\ndata: ${JSON.stringify(snapshot(me))}\n\n`); const c = { res, me }; clients.add(c); req.on('close', () => clients.delete(c)); return; }
    const m = u.pathname.match(/^\/api\/alerts\/(\w+)\/ack$/); if (m && req.method === 'POST') { const a = db.alerts.find((x) => x.id === m[1]); if (a) { a.ack = true; a.by = me.sub; save(); } return json(res, 200, { ok: !!a }); }
    if (u.pathname === '/api/report.csv') { const rows = ['site,province,district,uptime_30d_pct,sla_target_pct,status,breach'].concat([...sites].sort((a, b) => a.up - b.up).map((t) => [t.id, t.prov, t.dist, t.up.toFixed(2), 99.5, t.status, t.up < 99.5 ? 'YES' : 'no'].join(','))); res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename=sla-compliance-report.csv' }); return res.end(rows.join('\n')); }
    return json(res, 404, { error: 'Not found' });
  }
  let f = path.join(DIST, path.normalize(u.pathname).replace(/^(\.\.[/\\])+/, '')); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, 'index.html');
  if (!fs.existsSync(f)) { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('Run "npm run build" first.'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(PORT, '0.0.0.0', () => { console.log(`TowerSight running on port ${PORT}`); for (const l of Object.values(os.networkInterfaces()).flat()) if (l.family === 'IPv4' && !l.internal) console.log(`  Phone/tablet on same Wi-Fi: http://${l.address}:${PORT}`); console.log(`  This PC: http://localhost:${PORT}`); });
process.on('SIGINT', () => { save(); process.exit(); });
