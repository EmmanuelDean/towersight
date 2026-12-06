# TowerSight – Tower Monitoring & Infrastructure Intelligence
Nano Byte · iHub Hackathon 2026 · Smart Tower Monitoring & Infrastructure Intelligence Platform

Full-stack platform: Node.js backend (auth, ingestion API, rules/anomaly engine, live stream, reports, persistence)
plus a responsive web/Android client with a satellite map of Zambia.

## Run it (PC, phone or tablet)
1. Install Node.js 18+ from https://nodejs.org
2. Open this folder in VS Code, then in the terminal:
```
npm install
npm start
```
3. The terminal prints two addresses:
   - This PC: http://localhost:3000
   - Phone/tablet on the same Wi-Fi: http://<your-PC-IP>:3000  (open it in Chrome/Safari, then "Add to Home Screen")
If the phone cannot connect, allow Node.js through the Windows firewall (Private networks).

Sign-in accounts (change them in `server/index.js`): 
- admin@towersight.ai / Tower@2026 (Administrator)
- noc@towersight.ai / Noc@2026 (NOC Operator)
- exec@towersight.ai / Exec@2026 (Executive)
- airtel@operators.zm / Airtel@2026 (Tenant view: sees only Airtel's sites)
Token secrets are generated automatically. Set `DEVICE_KEY` and `PORT` as environment variables if needed.

## AI assistant
Open "Assistant" in the app. Without a key it answers from built-in analysis of live data. To enable AI answers, copy `.env.example` to `.env`,
paste your Anthropic API key after `ANTHROPIC_API_KEY=`, and restart `npm start`. The key stays on the server and never reaches the browser.
The server sends the assistant a summary of live site data with each question.

## New in this version
Load-shedding planner (sites whose battery plus diesel will not cover today's expected outage), refuel-run ordering per province,
tenant-restricted accounts, and the Assistant. Not built yet: offline technician app, billing, trained ML models.

## Android APK
Push this folder to a GitHub repo > Actions > "Build Android APK" > Run workflow > download `TowerSight-apk`.
(Or locally: `npm run android:add`, `npm run android:sync`, `npm run android:open`, then Build APK in Android Studio.)
Install the APK, and on the sign-in screen enter the Server address, e.g. `http://192.168.1.10:3000` (your PC running `npm start`).

## Architecture
```
Device simulator / real gateways --POST /api/ingest (X-Device-Key)--> Rules + anomaly engine --> store (data/db.json)
                                                                              |-> /api/stream (live, SSE) --> web / Android client
                                                                              |-> /api/state, /api/alerts/:id/ack, /api/report.csv (JWT)
```
- Telemetry in this build is produced by the built-in device simulator (`server/sim.js`) because no field sensors are installed yet.
  It publishes through the same ingestion API real gateways will use, so connecting hardware does not change the platform.
  Say this plainly when presenting: it is a working platform driven by simulated telemetry, ready for a pilot.
- Fuel-theft detection: statistical rule (sharp fuel loss while the generator is not running). Isolation Forest/XGBoost are roadmap items.
- Storage is a JSON file for portability; production target is PostgreSQL + TimescaleDB, MQTT broker at the edge.
- Security: scrypt password hashing, HMAC-signed tokens (12 h), device-key ingestion. Production: HTTPS, rate limiting, audit log.

## Files
`server/index.js` API + rules engine · `server/sim.js` device simulator · `src/` client · `docs/` specification and roadmap
