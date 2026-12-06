// Client data layer: pulls state from the TowerSight API and keeps live arrays updated over a server-sent event stream.
export const PR = { Lusaka:[28.28,-15.41], Copperbelt:[28.2,-12.95], Northern:[31.1,-10.2], Eastern:[32.6,-13.6], Southern:[26.9,-16.8], Western:[23.2,-15.3], Central:[28.5,-14.4], Luapula:[28.8,-10.5], 'North-Western':[25.8,-12.2], Muchinga:[32,-11.2] };
export const PW = ['Grid','Solar','Generator','Battery'];
export const sites = [], alerts = [], hist = [];
export const API = () => localStorage.getItem('ts_server') || '';
export const cnt = (k) => sites.filter((t) => t.status === k).length;
export const health = () => sites.length ? Math.round((cnt('online') + cnt('degraded') * .5) / sites.length * 1000) / 10 : 0;
export const avg = (k) => sites.length ? sites.reduce((a, t) => a + t[k], 0) / sites.length : 0;
export const thefts = () => sites.filter((t) => t.theft).map((t) => ({ t, drop: t.theftDrop || 0, risk: t.theftRisk || 80 }));
const apply = (d) => { sites.length = 0; sites.push(...d.sites); alerts.length = 0; alerts.push(...d.alerts); hist.length = 0; hist.push(...d.hist); };
export async function login(email, password) {
  const r = await fetch(API() + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Sign-in failed'); return j;
}
let es;
export function connect(token, onUpdate, onDown) {
  if (es) es.close();
  es = new EventSource(`${API()}/api/stream?token=${encodeURIComponent(token)}`);
  es.addEventListener('state', (e) => { apply(JSON.parse(e.data)); onUpdate(); });
  es.onerror = () => { if (es.readyState === 2) onDown(); };
}
export const disconnect = () => es && es.close();
export const ackAlert = (token, id) => fetch(`${API()}/api/alerts/${id}/ack`, { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
export async function downloadReport(token) {
  const r = await fetch(API() + '/api/report.csv', { headers: { Authorization: 'Bearer ' + token } });
  const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = 'sla-compliance-report.csv'; a.click();
}
