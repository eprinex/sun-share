# Sun-Share v1.2 — Implementation Prompt (10 features)

You are shipping a production polish pass for **Sun-Share** (Wi‑Fi LAN share app: Electron PC + Capacitor Android).

## Must fix (from user)
- Devices tab shows no devices → fix discovery + presence hub
- Long filenames blow mobile layout → truncate + sticky **Çek** bar
- Want previews when possible
- Clipboard: pick/preview from clipboard then send (PC + phone)
- Feel like a real app, professional

## Ship these 10 features
1. **Presence hub** — clients POST `/api/presence`; servers expose GET `/api/presence`; Devices list merges scan + presence (phones appear on PC).
2. **Manual IP + big LAN IPs** — Devices: add IP field; PC shows its LAN URLs large for easy join.
3. **Smart scan** — seed cache/manual first; fast pass (.1–.80) then full /24; higher concurrency; keep last-known.
4. **App-like file rows** — single-line ellipsis names; size badge; no horizontal grow; sticky bottom action **Çek / Önizle**.
5. **Preview sheet** — images inline; `.txt`/`.md`/`.json` text preview; others show meta + icon.
6. **Clipboard studio** — sheet: read text and/or image; preview; confirm → publish to network/device.
7. **One-tap send-to-device** — from Devices card: jump to Gönder with that device preselected.
8. **Transfer history** — last 20 sends/downloads in localStorage; reopen path / code.
9. **Multi-select pull** — select several files → sticky “Seçilenleri çek”.
10. **Share controls** — stop/delete share (owner host); ping/latency on device cards; polished empty/skeleton states.

## Constraints
- Keep sun amber theme; tabs: Gönder · Ortak · Cihazlar
- Download still streams to `İndirilenler/SunShare`
- Build Android APK + note PC path after changes
- Turkish UI copy, concise
