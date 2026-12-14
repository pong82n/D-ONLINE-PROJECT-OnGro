# OnGro GPS — SMS GPS Tracking & Google Maps API Telemetry

A GPS tracking web application where devices register using **only an SMS phone number**, with instant add/delete management, location logs plotted on **Google Maps**, and a built-in **REST & SMS Webhook API**.

## Features

- **SMS-Only Device Registration:** Add a GPS device using just an SMS number (e.g., `+639171234567`). Labels and notes are optional.
- **Add & Delete SMS GPS Numbers:** Manage registered SMS devices in the sidebar or via REST API (`POST /api/devices`, `DELETE /api/devices/:id`).
- **Google Maps Location Logging:**
  - Supports **Google Maps JavaScript SDK** when you enter your Google Maps API key in **Settings**.
  - Works out-of-the-box without a key using **Google Maps Street/Satellite Hybrid tiles**, **Google Maps Embed view**, and direct **Open in Google Maps** links on every marker and log row.
- **REST & Universal SMS Webhook API:**
  - `GET /api/health` — Server health check
  - `GET /api/devices` — List registered SMS GPS devices
  - `POST /api/devices` — Register device (`{ "phone": "+639171234567" }`)
  - `DELETE /api/devices/:id` or `DELETE /api/devices?phone=...` — Delete an SMS GPS number
  - `GET /api/locations` — Retrieve location logs (supports `?deviceId=`, `?phone=`, `?limit=`)
  - `POST /api/locations` — Log coordinates (`{ "phone": "+639171234567", "lat": 14.5995, "lng": 120.9842 }`)
  - `POST /api/sms/webhook` — Parse raw SMS messages (Twilio `From`/`Body`, Google Maps URLs, `lat:.. lng:..`, or `lat, lng`)

## Running Locally

### Option 1: Windows PowerShell Server (No Node.js required)
```powershell
powershell -ExecutionPolicy Bypass -File .\dev-server.ps1 -Port 4173
```
Then open `http://localhost:4173`.

### Option 2: Node.js Server / Vercel Deployment
```bash
npm start
```
Or deploy directly to Vercel (uses `api/index.js` and `vercel.json`).

### Option 3: Static Browser Mode
Open `index.html` directly in your browser (uses `localStorage` automatically if no backend server is running).
