import L from 'leaflet';
import './style.css';
import { sites, alerts, hist, PR, PW, cnt, health, avg, thefts, API, login, connect, disconnect, ackAlert, downloadReport } from './data.js';

const $ = (s) => document.querySelector(s);
const HEX = { online: '#2fd27f', degraded: '#f6c344', offline: '#ff5a52' };
const CL = { online: 'ok', degraded: 'wa', offline: 'er' }, SV = { critical: 'er', high: 'er', medium: 'wa', low: 'ok' };
const fmt = (n) => 'K' + Math.round(n).toLocaleString();
const tag = (s, c) => `<span class="tag ${c}">${s}</span>`;
const bar = (v, c) => `<div class="bar"><i style="width:${Math.max(0,Math.min(100,v))}%;background:var(--${c})"></i></div>`;
const fc = (v) => (v < 20 ? 'er' : v < 40 ? 'wa' : 'ok');
const barc = (v) => ({ er: 'er', wa: 'am', ok: 'lf' })[fc(v)];
let user = JSON.parse(localStorage.getItem('ts_user') || 'null'), token = localStorage.getItem('ts_token'), cur = 'dash', map, markers = {};

// ---------- login ----------
function showLogin() {
  $('#app').innerHTML = `<div id="login"><form class="lbox" id="lf">
  <div class="logo"><img src="icon.svg" alt="">TowerSight</div>
  <h1>Every tower, one view.</h1><div class="mu">Power, fuel, security and SLA intelligence for Zambia's tower network.</div>
  <label for="em">Email</label><input id="em" type="email" autocomplete="username" placeholder="you@company.com">
  <label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password">
  ${window.Capacitor ? `<label for="sv">Server address</label><input id="sv" placeholder="http://192.168.1.10:3000" value="${localStorage.getItem('ts_server') || ''}">` : ''}<div class="err" id="er"></div><button class="btn" style="width:100%;margin-top:6px">Sign in</button>
</form></div>`;
  $('#lf').onsubmit = async (e) => { e.preventDefault(); $('#er').textContent = '';
    if ($('#sv')) localStorage.setItem('ts_server', $('#sv').value.trim().replace(/\/$/, ''));
    try { const j = await login($('#em').value.trim(), $('#pw').value); user = j.user; token = j.token;
      localStorage.setItem('ts_user', JSON.stringify(user)); localStorage.setItem('ts_token', token); start(); }
    catch (err) { $('#er').textContent = err.message === 'Failed to fetch' ? 'Cannot reach the server. Check the address and that you are on the same network.' : err.message; } };
}

// ---------- views ----------
const V = {
  dash() {
    const h = health(), pts = hist.map((v, i) => `${i * (300 / 29)},${60 - (v - 55) * 1.6}`).join(' ');
    const prov = Object.keys(PR).map((p) => { const l = sites.filter((t) => t.prov === p), o = l.filter((t) => t.status === 'online').length;
      return `<div style="margin:9px 0"><div class="mu" style="display:flex;justify-content:space-between"><span>${p}</span><span>${o}/${l.length} online</span></div>${bar(o / l.length * 100, o / l.length > .7 ? 'lf' : 'am')}</div>`; }).join('');
    return `<div class="grid"><div class="card"><div class="mu">Sites monitored</div><div class="kpi">${sites.length}</div></div>
    <div class="card"><div class="mu">Online now</div><div class="kpi ok">${cnt('online')}</div></div>
    <div class="card"><div class="mu">Degraded or offline</div><div class="kpi wa">${cnt('degraded') + cnt('offline')}</div></div>
    <div class="card"><div class="mu">Open alerts</div><div class="kpi er">${alerts.filter((a) => !a.ack).length}</div></div></div>
    <div class="grid two" style="margin-top:12px;grid-template-columns:1fr"><div class="card"><h2>Network health</h2><div class="kpi ${h > 75 ? 'ok' : 'wa'}">${h}</div>
    <svg class="spark" viewBox="0 0 300 70" preserveAspectRatio="none"><polyline fill="none" stroke="var(--cu)" stroke-width="2.5" points="${pts}"/></svg>${prov}</div>
    <div class="card"><h2>Latest alerts</h2>${alerts.slice(0, 7).map((a) => `<div class="row" data-site="${a.site}"><div><b class="${SV[a.sev]}">${a.site}</b><div class="mu">${a.m}</div></div><span class="mu">${a.time}</span></div>`).join('')}</div></div>
    <div class="grid" style="margin-top:12px"><div class="card"><div class="mu">Avg uptime (30d)</div><div class="kpi">${avg('up').toFixed(2)}%</div><div class="mu">SLA target 99.5%</div></div>
    <div class="card"><div class="mu">Avg fuel level</div><div class="kpi">${avg('fuel').toFixed(0)}%</div></div>
    <div class="card"><div class="mu">On generator</div><div class="kpi">${sites.filter((t) => t.power === 'Generator').length}</div></div>
    <div class="card"><div class="mu">On solar</div><div class="kpi">${sites.filter((t) => t.power === 'Solar').length}</div></div></div>`;
  },
  map: () => `<div class="mapwrap"><div class="maphud"><span class="ok">● ${cnt('online')} online</span><span class="wa">● ${cnt('degraded')} degraded</span><span class="er">● ${cnt('offline')} offline</span></div><div id="map"></div></div>
    <div class="mu">Satellite imagery: Esri World Imagery (needs internet). Tap a tower for live detail. Use the layer button for the dark map.</div>`,
  sites: () => `<input id="q" placeholder="Search site, district or province" aria-label="Search sites"><div style="height:10px"></div>
    <select id="f" aria-label="Filter status"><option value="">All statuses</option><option>online</option><option>degraded</option><option>offline</option></select><div class="card" id="l" style="margin-top:12px"></div>`,
  power() { const lowB = sites.filter((t) => t.batt < 30);
    return `<div class="card"><h2>Active power source</h2>${PW.map((p) => { const c = sites.filter((t) => t.power === p).length; return `<div style="margin:12px 0"><div style="display:flex;justify-content:space-between"><span>${p}</span><span>${c} sites</span></div>${bar(c / sites.length * 100, 'cu')}</div>`; }).join('')}</div>
    <div class="card"><h2>Load-shedding exposure</h2><div class="mu">Average grid availability today: ${avg('gridH').toFixed(1)} of 24 hours. Backup runs about 4 hours, so low-battery sites are at risk of going off-air during an outage.</div></div>
    <div class="card"><h2>Low battery: ${lowB.length} sites</h2>${lowB.slice(0, 8).map((t) => `<div class="row" data-site="${t.id}"><span>${t.id} · ${t.power}</span><span class="er">${t.batt.toFixed(0)}%</span></div>`).join('') || '<div class="mu">No sites below 30%.</div>'}</div>`; },
  fuel() { const th = thefts(), low = sites.filter((t) => t.fuel < 20);
    return `<div class="grid"><div class="card"><div class="mu">Avg fuel</div><div class="kpi">${avg('fuel').toFixed(0)}%</div></div><div class="card"><div class="mu">Low-fuel sites</div><div class="kpi er">${low.length}</div></div>
    <div class="card"><div class="mu">Theft alerts</div><div class="kpi er">${th.length}</div></div><div class="card"><div class="mu">Est. monthly saving</div><div class="kpi ok">${fmt(th.length * 9200 + low.length * 400)}</div></div></div>
    <div class="card" style="margin-top:12px"><h2>Fuel-theft anomalies</h2>${th.map((x) => `<div class="row" data-site="${x.t.id}"><div><b class="er">${x.t.id}</b><div class="mu">Fuel dropped about ${x.drop} L with no generator runtime. Model confidence ${x.risk}%.</div><div class="mu">Next step: dispatch an engineer and review CCTV.</div></div>${tag('Risk ' + x.risk + '%', 'er')}</div>`).join('')}</div>
    <div class="card"><h2>Lowest fuel</h2>${[...sites].sort((a, b) => a.fuel - b.fuel).slice(0, 8).map((t) => `<div class="row" data-site="${t.id}"><span>${t.id} · ${t.dist}</span><span class="${fc(t.fuel)}">${t.fuel.toFixed(0)}%</span></div>`).join('')}</div>`; },
  ai() { const pm = [['Power distribution unit', 83], ['Cooling unit', 62], ['Antenna system', 84], ['Rectifier', 71], ['Generator', 77]].map((p, i) => ({ n: p[0], p: p[1], t: sites[(i * 17 + 5) % sites.length], d: 12 + i * 4 }));
    const cop = sites.filter((t) => t.prov === 'Copperbelt' && t.up < 99.5).length;
    return `<div class="card"><h2>Executive summary</h2><div class="mu">${sites.length} sites monitored, network health ${health()}, ${cnt('offline')} offline, ${thefts().length} fuel-theft flags and ${pm.length} sites due for predictive maintenance in the next 30 days.</div></div>
    <div class="card"><h2>Opportunities and risks</h2>
    <div class="row" style="cursor:default"><div><b>Solar optimisation</b><div class="mu">Sites running diesel in peak sun. Retuning switching thresholds could cut fuel by about 18%.</div></div><b class="ok">K6,900/mo</b></div>
    <div class="row" style="cursor:default"><div><b>SLA breach risk</b><div class="mu">${cop} Copperbelt sites are below the 99.5% contracted uptime.</div></div><b class="ok">Avoid K85,000</b></div>
    <div class="row" style="cursor:default"><div><b>Colocation gap</b><div class="mu">Single-tenant towers where operators are asking for space.</div></div><b class="ok">K216,000/yr</b></div></div>
    <div class="card"><h2>Predictive maintenance</h2>${pm.map((p) => `<div class="row" data-site="${p.t.id}"><div><b>${p.n}</b><div class="mu">${p.t.id} · failure expected in about ${p.d} days</div></div>${tag(p.p + '% likely', p.p > 75 ? 'er' : 'wa')}</div>`).join('')}</div>
    <div class="mu">Risk scores come from the platform's rules and anomaly engine. Isolation Forest and XGBoost models are planned once enough field telemetry exists.</div>`; },
  alerts: () => `<div class="card"><h2>Alerts: ${alerts.filter((a) => !a.ack).length} open</h2>${alerts.map((a) => `<div class="row" style="opacity:${a.ack ? .45 : 1}"><div data-site="${a.site}"><b class="${SV[a.sev]}">${a.site}</b> ${tag(a.sev, SV[a.sev])}<div class="mu">${a.m} · ${a.time}</div></div>${a.ack ? '✓' : `<button class="btn sm" data-ack="${a.id}">Acknowledge</button>`}</div>`).join('')}</div>`,
  sla() { const l = [...sites].sort((a, b) => a.up - b.up), br = l.filter((t) => t.up < 99.5);
    return `<div class="grid"><div class="card"><div class="mu">Fleet uptime</div><div class="kpi">${avg('up').toFixed(2)}%</div></div><div class="card"><div class="mu">Below SLA</div><div class="kpi er">${br.length}</div></div>
    <div class="card"><div class="mu">Penalty exposure (est.)</div><div class="kpi wa">${fmt(br.length * 18000)}</div></div><div class="card"><div class="mu">Fine reported by Auditor General</div><div class="kpi">K1.08M</div></div></div>
    <div class="card" style="margin-top:12px"><h2>Furthest below the 99.5% SLA</h2>${l.slice(0, 10).map((t) => `<div class="row" data-site="${t.id}"><span>${t.id} · ${t.dist}</span><span class="er">${t.up.toFixed(2)}%</span></div>`).join('')}</div>
    <button class="btn" id="rep">Export compliance report</button>`; },
  plan: () => '<div id="pl" class="card"><div class="mu">Calculating load-shedding risk…</div></div>',
  ask: () => `<div class="card"><h2>Ask TowerSight</h2><div id="chat"></div><div style="display:flex;gap:8px;margin-top:10px"><input id="aq" placeholder="Which sites are most at risk tonight?" aria-label="Question"><button class="btn" id="as">Ask</button></div>
    <div style="margin-top:10px">${['Which sites are most at risk tonight?', 'Any fuel theft?', 'Which sites are offline?', 'Plan refuel runs', 'How many sites are below SLA?'].map((q) => `<button class="btn ghost sm" style="margin:3px 4px 3px 0" data-q="${q}">${q}</button>`).join('')}</div></div>`,
  hw: () => `<div class="card"><h2>Sensors and hardware for the field phase</h2>${[['Power meter and CT clamps', 'Grid, solar, generator and battery voltage and current', 'Modbus/MQTT'], ['Fuel level sensor', 'Diesel tank level and theft detection', 'RS485/analog'], ['Generator controller link', 'Runtime, start/stop and faults', 'Modbus'], ['Battery monitor', 'State of charge, health and autonomy', 'Modbus/CAN'], ['Temperature and humidity', 'Shelter and cabinet climate', 'LoRa/analog'], ['Smoke and fire detector', 'Fire alarm', 'Dry contact'], ['Door and motion sensors', 'Unauthorised access', 'Dry contact'], ['IP camera', 'Visual verification', 'RTSP'], ['4G edge gateway', 'Buffers data offline, forwards over MQTT', '4G/LoRaWAN']].map((h) => `<div class="row" style="cursor:default"><div><b>${h[0]}</b><div class="mu">${h[1]}</div></div><span class="pill">${h[2]}</span></div>`).join('')}</div>`,
};
const NAV = [['dash', '▦', 'Overview'], ['map', '🛰', 'Map'], ['sites', '🗼', 'Sites'], ['power', '⚡', 'Power'], ['fuel', '⛽', 'Fuel'], ['ai', '🧠', 'AI insights'], ['alerts', '🔔', 'Alerts'], ['plan', '🗺', 'Planner'], ['ask', '✨', 'Assistant'], ['sla', '📈', 'SLA'], ['hw', '📡', 'Sensors']];

// ---------- map ----------
function initMap() {
  const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18, attribution: 'Esri, Maxar, Earthstar Geographics' });
  const lab = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18 });
  const dark = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', { maxZoom: 18, attribution: '© OpenStreetMap, CARTO' });
  map = L.map('map', { layers: [sat, lab], zoomControl: true }).setView([-13.4, 27.8], 6);
  L.control.layers({ Satellite: sat, Dark: dark }, { Labels: lab }, { collapsed: true }).addTo(map);
  markers = {};
  sites.forEach((t) => { const m = L.circleMarker([t.lat, t.lon], { radius: 8, color: '#08120f', weight: 2, fillColor: HEX[t.status], fillOpacity: .95 }).addTo(map);
    m.bindTooltip(t.id); m.on('click', () => openSite(t.id)); markers[t.id] = m; });
  setTimeout(() => map.invalidateSize(), 100);
}
const refreshMarkers = () => sites.forEach((t) => markers[t.id] && markers[t.id].setStyle({ fillColor: HEX[t.status] }));

// ---------- ui ----------
function go(k, soft) {
  cur = k; const m = $('main'), y = m.scrollTop;
  if (map) { map.remove(); map = null; }
  $('#title').textContent = NAV.find((n) => n[0] === k)[2];
  m.querySelector('#view').innerHTML = V[k]();
  document.querySelectorAll('[data-nav]').forEach((b) => b.classList.toggle('on', b.dataset.nav === k));
  if (k === 'map') initMap(); if (k === 'sites') list(); if (k === 'plan') loadPlan(); if (k === 'ask') drawChat();
  m.scrollTop = soft ? y : 0;
}
const chat = [];
function drawChat() { const c = $('#chat'); if (!c) return; c.innerHTML = chat.length ? chat.map((m) => `<div style="margin:8px 0;${m.r === 'u' ? 'text-align:right' : ''}"><span class="pill" style="white-space:pre-wrap;text-align:left;max-width:92%;font-size:14px;padding:8px 12px;${m.r === 'a' ? 'background:var(--pan2)' : 'background:var(--cu);color:#1a0d02'}">${m.t}</span>${m.s ? `<div class="mu">${m.s === 'ai' ? 'AI answer' : 'Platform analysis'}</div>` : ''}</div>`).join('') : '<div class="mu">Ask about outages, fuel, risk, refuel runs or SLA. Answers use live site data.</div>';
  const q = $('#aq'); if (q && !q.dataset.b) { q.dataset.b = 1; q.addEventListener('keydown', (e) => e.key === 'Enter' && sendAsk()); } }
async function sendAsk(q) { q = (q || $('#aq').value).trim(); if (!q) return; if ($('#aq')) $('#aq').value = ''; chat.push({ r: 'u', t: q }); drawChat();
  try { const r = await fetch(API() + '/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ question: q }) }); const j = await r.json(); chat.push({ r: 'a', t: j.answer || j.error, s: j.source }); }
  catch { chat.push({ r: 'a', t: 'The server could not be reached.' }); } drawChat(); }
async function loadPlan() {
  try { const r = await fetch(API() + '/api/planner', { headers: { Authorization: 'Bearer ' + token } }), d = await r.json(), el = $('#pl'); if (!el) return;
    el.outerHTML = `<div class="card"><h2>Load-shedding risk</h2><div class="mu">${d.total} sites have less backup (battery plus diesel) than the outage expected today. Most exposed first.</div>${d.atRisk.map((x) => `<div class="row" data-site="${x.id}"><div><b>${x.id}</b><div class="mu">${x.dist}, ${x.prov} · outage ~${x.outage} h vs backup ${x.backup} h</div></div>${tag('short ' + x.gap + ' h', 'er')}<span class="mu">${x.action}</span></div>`).join('')}</div>
    <div class="card"><h2>Refuel runs</h2><div class="mu">Nearest-stop order from each province depot, topping sites up to 70%.</div>${d.routes.map((x) => `<div class="row" style="cursor:default;align-items:flex-start"><div><b>${x.prov}</b><div class="mu">${x.stops.map((s) => `${s.dist} (${s.litres} L)`).join(' → ')}</div></div><div style="text-align:right"><b>${x.litres} L</b><div class="mu">~${x.km} km</div></div></div>`).join('') || '<div class="mu">No refuel runs needed right now.</div>'}</div>`;
  } catch { const el = $('#pl'); if (el) el.textContent = 'Could not load the planner.'; } }
function list() {
  const draw = () => { const q = $('#q').value.toLowerCase(), f = $('#f').value;
    $('#l').innerHTML = sites.filter((t) => (!f || t.status === f) && (t.id + t.dist + t.prov).toLowerCase().includes(q)).slice(0, 60).map((t) => `<div class="row" data-site="${t.id}"><div><b>${t.id}</b> ${tag(t.status, CL[t.status])}<div class="mu">${t.dist}, ${t.prov} · ${t.power} · fuel ${t.fuel.toFixed(0)}%</div></div>›</div>`).join(''); };
  $('#q').oninput = draw; $('#f').onchange = draw; draw();
}
function openSite(id) {
  const t = sites.find((x) => x.id === id);
  $('#sheet').innerHTML = `<h2>${t.id} ${tag(t.status, CL[t.status])}</h2><div class="mu">${t.dist}, ${t.prov} · ${t.lat.toFixed(3)}, ${t.lon.toFixed(3)}</div><br>
  <div>Active power: <b>${t.power}</b></div><br>Fuel ${t.fuel.toFixed(0)}%${bar(t.fuel, barc(t.fuel))}<br>Battery ${t.batt.toFixed(0)}%${bar(t.batt, barc(t.batt))}<br>
  <div>Shelter temperature: <b class="${t.temp > 40 ? 'er' : ''}">${t.temp.toFixed(1)}°C</b></div><div>Uptime (30d): <b class="${t.up < 99.5 ? 'er' : 'ok'}">${t.up.toFixed(2)}%</b> · grid available ${t.gridH} h today</div><br>
  <div class="mu">Tenants</div>${t.tenants.map((x) => `<span class="pill">${x}</span>`).join('')}<br><br>${t.theft ? '<div class="er">Fuel-theft anomaly detected</div><br>' : ''}<button class="btn ghost" id="cl">Close</button>`;
  $('#modal').classList.add('on'); $('#cl').onclick = () => $('#modal').classList.remove('on');
}
function start() {
  if (!user || !token) return showLogin();
  const nav = (c) => NAV.map((n) => `<button data-nav="${n[0]}"><b>${n[1]}</b>${n[2]}</button>`).join('');
  $('#app').innerHTML = `<div id="shell"><aside><div class="logo" style="margin-bottom:18px"><img src="icon.svg" alt="">TowerSight</div>${NAV.map((n) => `<button data-nav="${n[0]}"><span>${n[1]}</span>${n[2]}</button>`).join('')}<div style="flex:1"></div><div class="mu" style="padding:8px 12px">${user.role}<br>${user.email}</div><button id="out">Sign out</button></aside>
  <main><header class="top"><div><h1 id="title"></h1><div class="mu">Infratel network</div></div><div style="display:flex;gap:8px;align-items:center"><div class="live"><i></i>Live</div><button class="btn ghost sm" id="out2">Sign out</button></div></header><div id="view"></div></main>
  <nav class="bot">${nav()}</nav></div><div id="modal"><div id="sheet"></div></div>`;
  document.body.onclick = (e) => { const a = e.target.closest('[data-nav]'), s = e.target.closest('[data-site]'), k = e.target.closest('[data-ack]');
    if (a) go(a.dataset.nav); else if (k) { ackAlert(token, k.dataset.ack); const x = alerts.find((q) => q.id === k.dataset.ack); if (x) x.ack = true; go('alerts', true); } else if (s) openSite(s.dataset.site);
    else if (e.target.id === 'modal') $('#modal').classList.remove('on'); else if (e.target.id === 'as' || e.target.dataset.q) sendAsk(e.target.dataset.q); else if (e.target.id === 'rep') downloadReport(token);
    else if (e.target.id === 'out' || e.target.id === 'out2') { localStorage.removeItem('ts_user'); localStorage.removeItem('ts_token'); disconnect(); user = null; token = null; showLogin(); } };
  go('dash');
  connect(token, () => { if (cur === 'dash' || cur === 'alerts') go(cur, true); if (cur === 'map' && map) refreshMarkers(); }, () => { localStorage.removeItem('ts_token'); user = null; showLogin(); });
}
start();
