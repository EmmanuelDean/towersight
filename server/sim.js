// Device simulator: behaves like field gateways publishing readings to /api/ingest.
// Replace with real sensor gateways (MQTT/HTTP) in production; the platform code does not change.
let s = 11; const R = () => (s = (s * 16807) % 2147483647) / 2147483647;
export const PR = { Lusaka:[28.28,-15.41,16], Copperbelt:[28.2,-12.95,14], Northern:[31.1,-10.2,7], Eastern:[32.6,-13.6,7], Southern:[26.9,-16.8,9], Western:[23.2,-15.3,6], Central:[28.5,-14.4,7], Luapula:[28.8,-10.5,6], 'North-Western':[25.8,-12.2,6], Muchinga:[32,-11.2,5] };
const DIST = { Lusaka:['Chilanga','Kafue','Chongwe','Lusaka CBD'], Copperbelt:['Kitwe','Ndola','Mufulira','Chingola'], Northern:['Kasama','Mbala'], Eastern:['Chipata','Petauke'], Southern:['Livingstone','Choma','Mazabuka'], Western:['Mongu','Kaoma'], Central:['Kabwe','Serenje'], Luapula:['Mansa','Samfya'], 'North-Western':['Solwezi','Kasempa'], Muchinga:['Chinsali','Mpika'] };
const PW = ['Grid','Solar','Generator','Battery'], TEN = ['Airtel','MTN','Zamtel','Zed Mobile','Liquid'];
export function createSites() {
  const out = [];
  for (const p in PR) { const [x,y,c] = PR[p]; for (let i=0;i<c;i++) { const r = R();
    const tn = TEN.filter(() => R() < .4).slice(0,4);
    out.push({ id:`ZM-${p.slice(0,3).toUpperCase()}-${String(i+1).padStart(3,'0')}`, prov:p, dist:DIST[p][i%DIST[p].length],
      lon:x+(R()-.5)*2.2, lat:y+(R()-.5)*1.6, status:r<.7?'online':r<.85?'degraded':'offline', power:PW[Math.floor(R()*4)],
      fuel:25+R()*70, batt:35+R()*65, temp:26+R()*14, up:96.5+R()*3.4, gridH:Math.round(4+R()*14), tenants:tn.length?tn:['Airtel'], fh:[], theft:false }); } }
  return out;
}
export function startSimulator(sites, ingest, ms = 3000) {
  let T = 0;
  setInterval(() => { T++;
    sites.forEach((t, i) => {
      const gen = t.power === 'Generator';
      let fuel = t.fuel - (gen ? .25 : .02) + (R() < .004 ? 40 : 0);
      if ((i === 4 && T % 40 === 8) || (i === 21 && T % 55 === 15)) fuel -= 7;   // fuel-siphoning events
      let power = t.power; if (R() < .004) power = PW[Math.floor(R() * 4)];
      let online = t.status !== 'offline'; if (R() < .003) online = !online;
      const status = !online ? 'offline' : (R() < .01 ? (t.status === 'degraded' ? 'online' : 'degraded') : (t.status === 'offline' ? 'online' : t.status));
      ingest({ id: t.id, status, power, fuel: Math.max(3, Math.min(100, fuel)),
        batt: Math.max(5, Math.min(100, t.batt + (power === 'Battery' ? -.6 : .4) + (R() - .5))),
        temp: Math.max(22, Math.min(48, t.temp + (R() - .5) * .9 + (R() < .01 ? 8 : 0))), gridH: t.gridH });
    }); }, ms);
}
