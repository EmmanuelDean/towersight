# Specifications

## Problem (sources: Auditor General 2024 report; ZICTA 2025-26 directives)
- Infratel incurred K1.08M penalties for operational downtime; earlier audits found ~81 towers earning no revenue.
- ZICTA gave Infratel and IHS 21 days to submit redundancy plans for all towers, warning of penalties.
- Load-shedding exceeds typical ~4 h battery backup. Operators lack unified visibility of power source, fuel and environment.
(Verify every figure against the original source before presenting.)

## Users
NOC operators, energy managers, executives, regulator-facing compliance staff.

## Functional requirements
1. Auth with roles (Admin / NOC / Executive).  2. Site status map (satellite) with colour-coded markers.
3. Power: active source per site, battery autonomy, load-shedding exposure.  4. Fuel: level, consumption, theft anomalies.
5. Environment/security: temperature, smoke, door, motion, CCTV link.  6. Alerts with severity, acknowledge, escalate.
7. SLA: uptime vs 99.5% target, penalty exposure, exportable ZICTA report.  8. AI: predictive maintenance, savings opportunities.
9. Commercial: tenancy per site, colocation opportunities.  10. Works on phone, tablet, PC; installable (PWA/APK).

## Target architecture (production)
Sensors > edge gateway (offline buffer) > MQTT (Mosquitto) > FastAPI ingest > TimescaleDB/PostgreSQL + Redis > REST/WebSocket > this client.
ML: Isolation Forest (fuel theft), XGBoost (failure / SLA-breach prediction). Security: TLS, JWT, RBAC, device API keys, audit log.

## Hardware list
Power meters/CT clamps, fuel level sensors, generator controller link, battery monitor, temperature/humidity, smoke, door/motion, IP camera, 4G/LoRa gateway.

## Non-functional
Responsive, offline-tolerant edge, 99.5% platform availability target, data privacy per Zambian regulations.
