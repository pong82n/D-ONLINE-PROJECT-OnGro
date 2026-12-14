(() => {
  'use strict';

  const LOCAL_STORAGE_KEY = 'ongro_gps_store_v1';
  const DEVICE_COLORS = ['#10b981', '#38bdf8', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6'];

  const state = {
    apiOnline: false,
    devices: [],
    locations: [],
    settings: {
      apiKey: 'ongro_live_demo_key_2026',
      requireApiKey: false,
      autoRegisterSms: true,
      googleMapsApiKey: ''
    },
    selectedDeviceId: null,
    selectedLocationId: null,
    mapMode: 'interactive', // 'interactive' | 'google-embed'
    tileStyle: 'google-street',
    activeSnippet: 'curl',
    leafletMap: null,
    leafletTileLayer: null,
    leafletOverlayGroup: null,
    googleMap: null,
    googleMarkers: [],
    googlePolylines: [],
    googleCircles: [],
    googleInfoWindow: null,
    googleSdkLoading: false,
    googleSdkKeyLoaded: ''
  };

  // ---------- Utilities ----------
  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizePhone(input) {
    if (!input || typeof input !== 'string') return '';
    const digits = input.trim().replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) return '';
    return `+${digits}`;
  }

  function isValidCoordinate(lat, lng) {
    return (
      typeof lat === 'number' &&
      typeof lng === 'number' &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    );
  }

  function parseSmsPayload(text) {
    if (!text || typeof text !== 'string') return null;
    const cleaned = text.trim();
    let lat = null;
    let lng = null;

    const mapsMatch = cleaned.match(/(?:[?&](?:q|query|ll)=|@)(?:loc:)?(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/i);
    if (mapsMatch) {
      lat = parseFloat(mapsMatch[1]);
      lng = parseFloat(mapsMatch[2]);
    }

    if (lat === null || lng === null) {
      const latMatch = cleaned.match(/\b(?:lat|latitude)\s*[:=]\s*(-?\d{1,3}(?:\.\d+)?)/i);
      const lngMatch = cleaned.match(/\b(?:lng|lon|long|longitude)\s*[:=]\s*(-?\d{1,3}(?:\.\d+)?)/i);
      if (latMatch && lngMatch) {
        lat = parseFloat(latMatch[1]);
        lng = parseFloat(lngMatch[1]);
      }
    }

    if (lat === null || lng === null) {
      const pairMatch = cleaned.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
      if (pairMatch) {
        lat = parseFloat(pairMatch[1]);
        lng = parseFloat(pairMatch[2]);
      }
    }

    if (!isValidCoordinate(lat, lng)) return null;

    const speedMatch = cleaned.match(/\b(?:speed|spd)\s*[:=]\s*(\d+(?:\.\d+)?)/i);
    const batteryMatch = cleaned.match(/\b(?:bat|battery|pwr)\s*[:=]\s*(\d{1,3})/i);
    const accMatch = cleaned.match(/\b(?:acc|accuracy)\s*[:=]\s*(\d+(?:\.\d+)?)/i);

    return {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      speed: speedMatch ? parseFloat(speedMatch[1]) : null,
      battery: batteryMatch ? Math.min(100, Math.max(0, parseInt(batteryMatch[1], 10))) : null,
      accuracy: accMatch ? parseFloat(accMatch[1]) : null
    };
  }

  function formatRelativeTime(iso) {
    if (!iso) return 'No ping yet';
    const diffMs = Date.now() - new Date(iso).getTime();
    if (diffMs < 60000) return 'Just now';
    const mins = Math.floor(diffMs / 60000);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return `${days}d ago`;
  }

  function formatTimestamp(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function googleMapsUrl(lat, lng) {
    return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
  }

  function getDeviceColor(deviceId) {
    const idx = state.devices.findIndex((d) => d.id === deviceId);
    return DEVICE_COLORS[(idx >= 0 ? idx : 0) % DEVICE_COLORS.length];
  }

  function showToast(message, isError = false) {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast${isError ? ' error' : ''}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3600);
  }

  async function copyText(text, label = 'Copied to clipboard') {
    try {
      await navigator.clipboard.writeText(text);
      showToast(label);
    } catch (_) {
      showToast('Copy failed — please select and copy manually.', true);
    }
  }

  function getHighAccuracyGpsPosition(onProgress) {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        return reject(new Error('Geolocation is not supported by this browser.'));
      }
      if (!window.isSecureContext) {
        return reject(new Error('Exact GPS requires HTTPS (or localhost). Open over https:// for satellite GPS.'));
      }

      const TARGET_ACCURACY_METERS = 30;
      const REFINE_WINDOW_MS = 10000;
      let watchId = null;
      let bestPosition = null;
      let settled = false;

      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(refineTimer);
        if (watchId !== null) {
          navigator.geolocation.clearWatch(watchId);
        }
        if (bestPosition) {
          resolve(bestPosition);
        } else {
          reject(err || new Error('Unable to acquire GPS location.'));
        }
      };

      const refineTimer = setTimeout(() => {
        finish(new Error('GPS lock timed out before getting a fix.'));
      }, REFINE_WINDOW_MS);

      watchId = navigator.geolocation.watchPosition(
        (position) => {
          const acc = typeof position.coords.accuracy === 'number' ? position.coords.accuracy : Infinity;
          const bestAcc = bestPosition && typeof bestPosition.coords.accuracy === 'number'
            ? bestPosition.coords.accuracy
            : Infinity;
          const ageMs = position.timestamp ? (Date.now() - position.timestamp) : 0;

          // Prefer fresher or tighter-accuracy fixes over coarse cell/Wi-Fi estimates
          if (!bestPosition || acc < bestAcc || (acc <= bestAcc + 10 && ageMs < 5000)) {
            bestPosition = position;
            if (typeof onProgress === 'function') {
              onProgress(bestPosition);
            }
          }

          if (acc <= TARGET_ACCURACY_METERS && ageMs <= 15000) {
            finish();
          }
        },
        (error) => {
          console.error(error);
          if (bestPosition) {
            finish();
            return;
          }
          if (error.code === 1) {
            finish(new Error('Location permission denied. Enable Location & Precise Location in browser settings.'));
          } else if (error.code === 2) {
            finish(new Error('GPS position unavailable. Turn on device GPS and move near an open window/sky.'));
          } else if (error.code === 3) {
            finish(new Error('GPS lock timed out. Move outdoors or retry.'));
          } else {
            finish(new Error(error.message || 'Unable to acquire GPS location.'));
          }
        },
        {
          enableHighAccuracy: true, // Forces GPS instead of cell/IP fallback
          timeout: 25000,
          maximumAge: 0             // Prevents using a cached old location
        }
      );
    });
  }

  function formatGpsSmsPayload(position) {
    const lat = position.coords.latitude;
    const lng = position.coords.longitude;
    const parts = [`lat:${lat.toFixed(6)}`, `lng:${lng.toFixed(6)}`];
    if (typeof position.coords.speed === 'number' && Number.isFinite(position.coords.speed)) {
      parts.push(`speed:${(position.coords.speed * 3.6).toFixed(1)}`);
    }
    if (typeof position.coords.accuracy === 'number' && Number.isFinite(position.coords.accuracy)) {
      parts.push(`acc:${Math.round(position.coords.accuracy)}`);
    }
    return {
      lat,
      lng,
      accuracy: position.coords.accuracy,
      smsText: parts.join(' ')
    };
  }

  function updateSmsAppLink() {
    const link = document.getElementById('openSmsAppLink');
    const phone = normalizePhone(document.getElementById('simPhoneInput').value);
    const body = (document.getElementById('simSmsBody').value || '').trim();
    if (phone && body) {
      link.href = `sms:${phone}?body=${encodeURIComponent(body)}`;
      link.classList.remove('hidden');
    } else {
      link.classList.add('hidden');
    }
  }

  // ---------- Local Fallback Store (when opened without backend server) ----------
  function getSeedLocalStore() {
    const now = Date.now();
    const d1 = {
      id: 'dev_sms_01',
      phone: '+639171048821',
      name: 'Unit 01 — Field Van',
      notes: 'SMS Tracker TK103',
      createdAt: new Date(now - 86400000 * 3).toISOString(),
      lastSeenAt: new Date(now - 1000 * 60 * 14).toISOString(),
      status: 'active'
    };
    const d2 = {
      id: 'dev_sms_02',
      phone: '+639185529044',
      name: 'Unit 02 — Courier Bike',
      notes: 'SMS Mini GPS',
      createdAt: new Date(now - 86400000 * 1).toISOString(),
      lastSeenAt: new Date(now - 1000 * 60 * 42).toISOString(),
      status: 'active'
    };
    return {
      settings: { ...state.settings },
      devices: [d1, d2],
      locations: [
        {
          id: 'loc_seed_01',
          deviceId: d1.id,
          phone: d1.phone,
          lat: 14.5995,
          lng: 120.9842,
          speed: 34.5,
          battery: 91,
          accuracy: 8,
          source: 'SMS Webhook',
          rawSms: 'lat:14.5995 lng:120.9842 speed:34.5 bat:91%',
          note: 'Manila Central Dispatch',
          timestamp: new Date(now - 1000 * 60 * 95).toISOString()
        },
        {
          id: 'loc_seed_02',
          deviceId: d1.id,
          phone: d1.phone,
          lat: 14.5764,
          lng: 121.0851,
          speed: 48.2,
          battery: 88,
          accuracy: 6,
          source: 'SMS Webhook',
          rawSms: 'https://maps.google.com/?q=14.5764,121.0851',
          note: 'Pasig Corridor Checkpoint',
          timestamp: new Date(now - 1000 * 60 * 48).toISOString()
        },
        {
          id: 'loc_seed_03',
          deviceId: d1.id,
          phone: d1.phone,
          lat: 14.5761,
          lng: 121.1753,
          speed: 22.0,
          battery: 85,
          accuracy: 5,
          source: 'REST API',
          rawSms: 'lat:14.5761, lng:121.1753, speed:22.0, bat:85%',
          note: 'Antipolo Yard Arrival',
          timestamp: new Date(now - 1000 * 60 * 14).toISOString()
        },
        {
          id: 'loc_seed_04',
          deviceId: d2.id,
          phone: d2.phone,
          lat: 14.5547,
          lng: 121.0244,
          speed: 29.4,
          battery: 76,
          accuracy: 10,
          source: 'SMS Webhook',
          rawSms: 'Lat:14.5547 Long:121.0244 Speed:29.4km/h',
          note: 'Makati CBD Dropoff',
          timestamp: new Date(now - 1000 * 60 * 42).toISOString()
        }
      ]
    };
  }

  function readLocalStore() {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.devices && parsed.locations) return parsed;
      }
    } catch (_) {}
    const seed = getSeedLocalStore();
    writeLocalStore(seed);
    return seed;
  }

  function writeLocalStore(data) {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
    } catch (_) {}
  }

  // ---------- API Client with Graceful Fallback ----------
  async function apiFetch(path, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };
    if (state.settings.apiKey) {
      headers['X-API-Key'] = state.settings.apiKey;
    }
    const res = await fetch(path, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  async function syncFromBackend() {
    if (window.location.protocol === 'file:') {
      throw new Error('Static file protocol');
    }
    const health = await apiFetch('/api/health', { method: 'GET' });
    if (!health.ok) throw new Error('Health check failed');
    state.apiOnline = true;
    const [settingsRes, devRes, locRes] = await Promise.all([
      apiFetch('/api/settings', { method: 'GET' }),
      apiFetch('/api/devices', { method: 'GET' }),
      apiFetch('/api/locations?limit=250', { method: 'GET' })
    ]);
    state.settings = settingsRes.settings || state.settings;
    state.devices = devRes.devices || [];
    state.locations = locRes.locations || [];
  }

  function syncFromLocal() {
    state.apiOnline = false;
    const local = readLocalStore();
    state.settings = { ...state.settings, ...(local.settings || {}) };
    state.devices = local.devices || [];
    state.locations = local.locations || [];
  }

  async function loadInitialData() {
    try {
      await syncFromBackend();
    } catch (_) {
      syncFromLocal();
    }
    updateConnectionBadge();
    populateSettingsForm();
    renderAll();
    ensureMapEngine();
  }

  function updateConnectionBadge() {
    const badge = document.getElementById('connectionBadge');
    const text = document.getElementById('connectionText');
    badge.className = 'status-pill ' + (state.apiOnline ? 'status-online' : 'status-local');
    text.textContent = state.apiOnline ? 'Live REST API Connected' : 'Browser Local Mode';
  }

  // ---------- CRUD Operations ----------
  async function registerSmsDevice(phoneInput, nameInput, notesInput) {
    const phone = normalizePhone(phoneInput);
    if (!phone) {
      throw new Error('Enter a valid SMS number (7 to 15 digits, e.g., +639171234567).');
    }

    if (state.apiOnline) {
      const res = await apiFetch('/api/devices', {
        method: 'POST',
        body: JSON.stringify({ phone, name: nameInput, notes: notesInput })
      });
      await syncFromBackend();
      return res.device;
    }

    const store = readLocalStore();
    if (store.devices.some((d) => d.phone === phone)) {
      throw new Error(`SMS number ${phone} is already registered.`);
    }
    const device = {
      id: `dev_${Math.random().toString(36).slice(2, 10)}`,
      phone,
      name: (nameInput || '').trim() || `GPS ${phone}`,
      notes: (notesInput || '').trim(),
      createdAt: new Date().toISOString(),
      lastSeenAt: null,
      status: 'waiting'
    };
    store.devices.unshift(device);
    writeLocalStore(store);
    syncFromLocal();
    return device;
  }

  async function deleteSmsDevice(deviceId) {
    if (state.apiOnline) {
      await apiFetch(`/api/devices/${encodeURIComponent(deviceId)}?deleteLogs=true`, {
        method: 'DELETE'
      });
      await syncFromBackend();
    } else {
      const store = readLocalStore();
      store.devices = store.devices.filter((d) => d.id !== deviceId);
      store.locations = store.locations.filter((l) => l.deviceId !== deviceId);
      writeLocalStore(store);
      syncFromLocal();
    }
    if (state.selectedDeviceId === deviceId) {
      state.selectedDeviceId = null;
    }
    if (state.selectedLocationId && !state.locations.some((l) => l.id === state.selectedLocationId)) {
      state.selectedLocationId = null;
    }
  }

  async function deleteLocationLog(locId) {
    if (state.apiOnline) {
      await apiFetch(`/api/locations/${encodeURIComponent(locId)}`, { method: 'DELETE' });
      await syncFromBackend();
    } else {
      const store = readLocalStore();
      store.locations = store.locations.filter((l) => l.id !== locId);
      writeLocalStore(store);
      syncFromLocal();
    }
    if (state.selectedLocationId === locId) {
      state.selectedLocationId = null;
    }
  }

  async function sendSmsWebhook(phoneInput, smsBody, note) {
    const phone = normalizePhone(phoneInput);
    if (!phone) {
      throw new Error('Valid SMS sender number is required.');
    }

    if (state.apiOnline) {
      const res = await apiFetch('/api/sms/webhook', {
        method: 'POST',
        body: JSON.stringify({ phone, message: smsBody, note })
      });
      await syncFromBackend();
      return res;
    }

    const parsed = parseSmsPayload(smsBody);
    if (!parsed) {
      throw new Error('Could not parse coordinates from SMS. Use e.g. "lat:14.5995 lng:120.9842" or a Google Maps link.');
    }
    const store = readLocalStore();
    let device = store.devices.find((d) => d.phone === phone);
    if (!device) {
      if (!store.settings.autoRegisterSms) {
        throw new Error(`SMS number ${phone} is not registered.`);
      }
      device = {
        id: `dev_${Math.random().toString(36).slice(2, 10)}`,
        phone,
        name: `SMS Device ${phone.slice(-4)}`,
        notes: 'Auto-registered via SMS Webhook',
        createdAt: new Date().toISOString(),
        lastSeenAt: null,
        status: 'active'
      };
      store.devices.unshift(device);
    }
    const ts = new Date().toISOString();
    const entry = {
      id: `loc_${Math.random().toString(36).slice(2, 10)}`,
      deviceId: device.id,
      phone: device.phone,
      lat: parsed.lat,
      lng: parsed.lng,
      speed: parsed.speed,
      battery: parsed.battery,
      accuracy: parsed.accuracy,
      source: 'SMS Webhook',
      rawSms: smsBody.trim(),
      note: (note || '').trim(),
      timestamp: ts
    };
    device.lastSeenAt = ts;
    device.status = 'active';
    store.locations.unshift(entry);
    writeLocalStore(store);
    syncFromLocal();
    return {
      ok: true,
      parsed,
      device,
      location: entry,
      googleMapsUrl: googleMapsUrl(entry.lat, entry.lng)
    };
  }

  async function saveSettings(newSettings) {
    if (state.apiOnline) {
      const res = await apiFetch('/api/settings', {
        method: 'POST',
        body: JSON.stringify(newSettings)
      });
      state.settings = res.settings;
    } else {
      const store = readLocalStore();
      if (newSettings.rotateApiKey) {
        store.settings.apiKey = `ongro_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
        delete newSettings.rotateApiKey;
      }
      store.settings = { ...store.settings, ...newSettings };
      writeLocalStore(store);
      state.settings = store.settings;
    }
    renderApiHub();
    ensureMapEngine();
  }

  // ---------- Filtering Helpers ----------
  function getFilteredLocations() {
    const query = (document.getElementById('logSearchInput').value || '').trim().toLowerCase();
    return state.locations.filter((loc) => {
      if (state.selectedDeviceId && loc.deviceId !== state.selectedDeviceId) {
        return false;
      }
      if (!query) return true;
      const hay = `${loc.phone} ${loc.lat},${loc.lng} ${loc.rawSms || ''} ${loc.note || ''} ${loc.source || ''}`.toLowerCase();
      return hay.includes(query);
    });
  }

  function getSelectedLocation() {
    if (state.selectedLocationId) {
      const exact = state.locations.find((l) => l.id === state.selectedLocationId);
      if (exact) return exact;
    }
    const visible = getFilteredLocations();
    return visible[0] || state.locations[0] || null;
  }

  // ---------- Rendering: Devices, Logs, HUD, API Hub ----------
  function renderAll() {
    renderDevices();
    renderLogsTable();
    renderSimulatorOptions();
    renderApiHub();
    renderHudAndLinks();
    renderMapMarkers();
  }

  function renderDevices() {
    const container = document.getElementById('deviceList');
    const search = (document.getElementById('deviceSearchInput').value || '').trim().toLowerCase();
    document.getElementById('deviceCount').textContent = String(state.devices.length);

    const filtered = state.devices.filter((d) => {
      if (!search) return true;
      return `${d.phone} ${d.name || ''} ${d.notes || ''}`.toLowerCase().includes(search);
    });

    if (filtered.length === 0) {
      container.innerHTML = `<div class="empty-state">No SMS GPS devices found.<br/>Register an SMS number above to start tracking.</div>`;
      return;
    }

    container.innerHTML = filtered
      .map((device) => {
        const latest = state.locations.find((l) => l.deviceId === device.id);
        const isSelected = state.selectedDeviceId === device.id;
        const statusClass = latest ? 'active' : 'waiting';
        const statusText = latest ? 'Active' : 'Waiting SMS';
        const coordText = latest ? `${latest.lat.toFixed(4)}, ${latest.lng.toFixed(4)}` : 'No coordinates';
        const color = getDeviceColor(device.id);

        return `
          <div class="device-card${isSelected ? ' selected' : ''}" data-device-id="${escapeHtml(device.id)}" role="listitem">
            <div class="device-card-top">
              <div>
                <div class="device-phone" style="border-left: 3px solid ${color}; padding-left: 7px;">
                  ${escapeHtml(device.phone)}
                </div>
                <div class="device-name">${escapeHtml(device.name || 'Unnamed GPS')}</div>
              </div>
              <div class="device-card-actions">
                <button
                  type="button"
                  class="btn-danger-ghost delete-device-btn"
                  data-delete-device="${escapeHtml(device.id)}"
                  title="Delete SMS GPS number"
                  aria-label="Delete ${escapeHtml(device.phone)}"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <polyline points="3 6 5 6 21 6"></polyline>
                    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                    <path d="M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>
                  </svg>
                </button>
              </div>
            </div>
            <div class="device-meta">
              <span class="dev-status ${statusClass}"><span class="mini-dot"></span>${statusText}</span>
              <span class="mono">${escapeHtml(coordText)}</span>
              <span>${escapeHtml(formatRelativeTime(latest ? latest.timestamp : device.lastSeenAt))}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderLogsTable() {
    const tbody = document.getElementById('logsTableBody');
    const items = getFilteredLocations();
    document.getElementById('logCount').textContent = String(items.length);

    const filterBadge = document.getElementById('logsFilterBadge');
    const filterText = document.getElementById('logsFilterText');
    if (state.selectedDeviceId) {
      const dev = state.devices.find((d) => d.id === state.selectedDeviceId);
      filterBadge.classList.remove('hidden');
      filterText.textContent = dev ? dev.phone : state.selectedDeviceId;
    } else {
      filterBadge.classList.add('hidden');
    }

    if (items.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-state">No GPS location logs match your current filter. Click <strong>Simulate SMS Ping</strong> or send a webhook request to log a location.</td></tr>`;
      return;
    }

    tbody.innerHTML = items
      .map((loc) => {
        const dev = state.devices.find((d) => d.id === loc.deviceId);
        const isActive = state.selectedLocationId === loc.id;
        const gUrl = googleMapsUrl(loc.lat, loc.lng);
        const telemetryParts = [];
        if (loc.speed !== null && loc.speed !== undefined) telemetryParts.push(`${loc.speed} km/h`);
        if (loc.battery !== null && loc.battery !== undefined) telemetryParts.push(`Bat ${loc.battery}%`);
        if (loc.accuracy !== null && loc.accuracy !== undefined) telemetryParts.push(`±${loc.accuracy}m`);

        return `
          <tr class="${isActive ? 'active-row' : ''}" data-log-id="${escapeHtml(loc.id)}">
            <td>
              <div>${escapeHtml(formatTimestamp(loc.timestamp))}</div>
              <div class="field-hint">${escapeHtml(formatRelativeTime(loc.timestamp))}</div>
            </td>
            <td>
              <div class="mono">${escapeHtml(loc.phone)}</div>
              <div class="field-hint">${escapeHtml(dev ? dev.name : 'Unregistered')}</div>
            </td>
            <td>
              <a class="coord-link" href="${gUrl}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">
                ${loc.lat.toFixed(6)}, ${loc.lng.toFixed(6)} ↗
              </a>
              ${loc.note ? `<div class="field-hint">${escapeHtml(loc.note)}</div>` : ''}
            </td>
            <td>${telemetryParts.length ? escapeHtml(telemetryParts.join(' · ')) : '<span class="field-hint">—</span>'}</td>
            <td>
              <span class="source-tag">${escapeHtml(loc.source || 'API')}</span>
              <div class="sms-snippet" title="${escapeHtml(loc.rawSms || '')}">${escapeHtml(loc.rawSms || '—')}</div>
            </td>
            <td class="text-right">
              <button
                type="button"
                class="btn btn-ghost btn-sm locate-log-btn"
                data-locate-id="${escapeHtml(loc.id)}"
                title="Locate on map"
              >Map</button>
              <button
                type="button"
                class="btn-danger-ghost delete-log-btn"
                data-delete-log="${escapeHtml(loc.id)}"
                title="Delete location log"
              >&times;</button>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function renderHudAndLinks() {
    const loc = getSelectedLocation();
    const hud = document.getElementById('mapHud');
    const openLink = document.getElementById('openGoogleMapsLink');
    const activeLabel = document.getElementById('mapActiveLabel');

    if (state.selectedDeviceId) {
      const dev = state.devices.find((d) => d.id === state.selectedDeviceId);
      activeLabel.textContent = dev ? `Tracking ${dev.phone} (${dev.name})` : 'Tracking selected device';
    } else {
      activeLabel.textContent = `Showing ${state.devices.length} registered SMS device(s)`;
    }

    if (!loc) {
      hud.classList.add('hidden');
      openLink.href = 'https://www.google.com/maps';
      return;
    }

    const dev = state.devices.find((d) => d.id === loc.deviceId);
    hud.classList.remove('hidden');
    document.getElementById('hudDeviceName').textContent = dev ? dev.name : 'SMS Tracker';
    document.getElementById('hudDevicePhone').textContent = loc.phone;
    document.getElementById('hudSource').textContent = loc.source || 'SMS';
    const accText = loc.accuracy !== null && loc.accuracy !== undefined ? ` (±${Math.round(loc.accuracy)}m)` : '';
    document.getElementById('hudCoords').textContent = `${loc.lat.toFixed(6)}, ${loc.lng.toFixed(6)}${accText}`;
    document.getElementById('hudSpeed').textContent = loc.speed !== null && loc.speed !== undefined ? `${loc.speed} km/h` : '—';
    document.getElementById('hudBattery').textContent = loc.battery !== null && loc.battery !== undefined ? `${loc.battery}%` : '—';
    document.getElementById('hudTime').textContent = formatRelativeTime(loc.timestamp);

    openLink.href = googleMapsUrl(loc.lat, loc.lng);

    if (state.mapMode === 'google-embed') {
      const frame = document.getElementById('googleEmbedFrame');
      const targetSrc = `https://maps.google.com/maps?q=${loc.lat},${loc.lng}&z=18&output=embed`;
      if (frame.getAttribute('data-coords') !== `${loc.lat},${loc.lng}`) {
        frame.src = targetSrc;
        frame.setAttribute('data-coords', `${loc.lat},${loc.lng}`);
      }
    }
  }

  function renderSimulatorOptions() {
    const select = document.getElementById('simPhoneSelect');
    const current = select.value;
    const options = [`<option value="">-- Pick Registered SMS --</option>`].concat(
      state.devices.map((d) => `<option value="${escapeHtml(d.phone)}">${escapeHtml(d.phone)} (${escapeHtml(d.name)})</option>`)
    );
    select.innerHTML = options.join('');
    if (current) select.value = current;
  }

  function renderApiHub() {
    const origin = window.location.protocol === 'file:' ? 'http://localhost:4173' : window.location.origin;
    const apiKey = state.settings.apiKey || 'ongro_live_demo_key_2026';
    document.getElementById('apiBaseUrlText').textContent = origin;
    document.getElementById('apiKeyText').textContent = apiKey;

    const snippets = {
      curl: `curl -X POST "${origin}/api/locations" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: ${apiKey}" \\
  -d '{
    "phone": "+639171048821",
    "lat": 14.5995,
    "lng": 120.9842,
    "speed": 38.4,
    "battery": 89,
    "note": "Manila Checkpoint"
  }'`,
      sms: `# Compatible with Twilio (From/Body), Android SMS Forwarder, or GSM HTTP gateways
curl -X POST "${origin}/api/sms/webhook" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: ${apiKey}" \\
  -d '{
    "phone": "+639171048821",
    "message": "https://maps.google.com/?q=14.6042,120.9822"
  }'`,
      device: `# Register GPS device using ONLY an SMS number
curl -X POST "${origin}/api/devices" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: ${apiKey}" \\
  -d '{ "phone": "+639179998888" }'

# Delete an SMS GPS number
curl -X DELETE "${origin}/api/devices?phone=%2B639179998888" \\
  -H "X-API-Key: ${apiKey}"`,
      js: `await fetch("${origin}/api/sms/webhook", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-API-Key": "${apiKey}"
  },
  body: JSON.stringify({
    phone: "+639171048821",
    message: "lat:14.5812 lng:121.0531 speed:44.0 bat:87%"
  })
});`,
      geolocation: `// Refines GPS via watchPosition until accuracy <= 30m (prevents 5km cell/Wi-Fi fallback)
const watchId = navigator.geolocation.watchPosition(
  async (position) => {
    const lat = position.coords.latitude;
    const lng = position.coords.longitude;
    const acc = Math.round(position.coords.accuracy);
    if (acc > 50) return; // Wait for tighter satellite GPS lock
    navigator.geolocation.clearWatch(watchId);
    await fetch("${origin}/api/sms/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": "${apiKey}"
      },
      body: JSON.stringify({
        phone: "+639171048821",
        message: \`lat:\${lat.toFixed(6)} lng:\${lng.toFixed(6)} acc:\${acc}\`
      })
    });
  },
  (error) => console.error(error),
  {
    enableHighAccuracy: true, // Forces GPS instead of cell/IP fallback
    timeout: 25000,
    maximumAge: 0             // Prevents using a cached old location
  }
);`
    };

    document.getElementById('snippetCodeBlock').textContent = snippets[state.activeSnippet] || snippets.curl;
  }

  function populateSettingsForm() {
    document.getElementById('googleMapsKeyInput').value = state.settings.googleMapsApiKey || '';
    document.getElementById('autoRegisterSmsToggle').checked = Boolean(state.settings.autoRegisterSms);
    document.getElementById('requireApiKeyToggle').checked = Boolean(state.settings.requireApiKey);
  }

  // ---------- Map Engines (Google Maps SDK / Leaflet Google-Tile Fallback / Google Embed) ----------
  function ensureMapEngine() {
    const interactiveEl = document.getElementById('interactiveMap');
    const googleEl = document.getElementById('googleMapsCanvas');
    const embedEl = document.getElementById('googleEmbedFrame');
    const badge = document.getElementById('mapEngineBadge');
    const tileSelect = document.getElementById('tileLayerSelect');

    if (state.mapMode === 'google-embed') {
      interactiveEl.classList.add('hidden');
      googleEl.classList.add('hidden');
      embedEl.classList.remove('hidden');
      tileSelect.classList.add('hidden');
      badge.textContent = 'Google Maps Embed';
      renderHudAndLinks();
      return;
    }

    embedEl.classList.add('hidden');

    const gKey = (state.settings.googleMapsApiKey || '').trim();
    if (gKey) {
      interactiveEl.classList.add('hidden');
      googleEl.classList.remove('hidden');
      tileSelect.classList.add('hidden');
      badge.textContent = 'Google Maps JS SDK';
      initOrLoadGoogleMapsSdk(gKey);
    } else {
      googleEl.classList.add('hidden');
      interactiveEl.classList.remove('hidden');
      tileSelect.classList.remove('hidden');
      badge.textContent = 'Google Maps Layer';
      initLeafletMap();
      renderMapMarkers();
    }
  }

  function initOrLoadGoogleMapsSdk(apiKey) {
    if (window.google && window.google.maps && state.googleSdkKeyLoaded === apiKey) {
      if (!state.googleMap) {
        state.googleMap = new window.google.maps.Map(document.getElementById('googleMapsCanvas'), {
          center: { lat: 14.585, lng: 121.05 },
          zoom: 12,
          mapTypeControl: true,
          streetViewControl: true
        });
        state.googleInfoWindow = new window.google.maps.InfoWindow();
      }
      renderMapMarkers();
      return;
    }

    if (state.googleSdkLoading) return;
    state.googleSdkLoading = true;
    const existing = document.getElementById('googleMapsSdkScript');
    if (existing) existing.remove();

    window.__onGroGoogleMapsReady = () => {
      state.googleSdkLoading = false;
      state.googleSdkKeyLoaded = apiKey;
      state.googleMap = new window.google.maps.Map(document.getElementById('googleMapsCanvas'), {
        center: { lat: 14.585, lng: 121.05 },
        zoom: 12,
        mapTypeControl: true,
        streetViewControl: true
      });
      state.googleInfoWindow = new window.google.maps.InfoWindow();
      renderMapMarkers();
    };

    const script = document.createElement('script');
    script.id = 'googleMapsSdkScript';
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&callback=__onGroGoogleMapsReady`;
    script.async = true;
    script.onerror = () => {
      state.googleSdkLoading = false;
      showToast('Failed to load Google Maps JS API — falling back to map layer.', true);
      state.settings.googleMapsApiKey = '';
      ensureMapEngine();
    };
    document.head.appendChild(script);
  }

  function initLeafletMap() {
    if (typeof window.L === 'undefined') {
      document.getElementById('interactiveMap').innerHTML =
        '<div class="empty-state">Map library could not load offline. Switch to Google Embed or check connection.</div>';
      return;
    }
    if (state.leafletMap) {
      setTimeout(() => state.leafletMap.invalidateSize(), 50);
      return;
    }
    state.leafletMap = window.L.map('interactiveMap', { zoomControl: true }).setView([14.585, 121.05], 12);
    state.leafletOverlayGroup = window.L.layerGroup().addTo(state.leafletMap);
    applyLeafletTileLayer();
  }

  function applyLeafletTileLayer() {
    if (!state.leafletMap || typeof window.L === 'undefined') return;
    if (state.leafletTileLayer) {
      state.leafletMap.removeLayer(state.leafletTileLayer);
    }

    const tileConfigs = {
      'google-street': {
        url: 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
        attr: 'Map data &copy; Google'
      },
      'google-hybrid': {
        url: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
        attr: 'Imagery &copy; Google'
      },
      osm: {
        url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        attr: '&copy; OpenStreetMap contributors'
      }
    };

    const cfg = tileConfigs[state.tileStyle] || tileConfigs['google-street'];
    state.leafletTileLayer = window.L.tileLayer(cfg.url, {
      maxZoom: 20,
      attribution: cfg.attr
    }).addTo(state.leafletMap);
  }

  function renderMapMarkers(fitBounds = true) {
    const visibleLocs = getFilteredLocations();
    if (state.mapMode === 'google-embed') return;

    if (state.settings.googleMapsApiKey && state.googleMap && window.google && window.google.maps) {
      renderGoogleSdkMarkers(visibleLocs, fitBounds);
      return;
    }

    if (!state.leafletMap || !state.leafletOverlayGroup || typeof window.L === 'undefined') return;
    state.leafletOverlayGroup.clearLayers();

    // Group chronologically by device to draw trail polylines
    const byDevice = new Map();
    for (const loc of visibleLocs) {
      if (!byDevice.has(loc.deviceId)) byDevice.set(loc.deviceId, []);
      byDevice.get(loc.deviceId).push(loc);
    }

    const bounds = [];

    for (const [deviceId, list] of byDevice.entries()) {
      const sorted = [...list].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
      const color = getDeviceColor(deviceId);
      const latLngs = sorted.map((l) => [l.lat, l.lng]);

      if (latLngs.length > 1) {
        window.L.polyline(latLngs, {
          color,
          weight: 3,
          opacity: 0.75,
          dashArray: '6, 6'
        }).addTo(state.leafletOverlayGroup);
      }

      sorted.forEach((loc, idx) => {
        const isLatest = idx === sorted.length - 1;
        const isSelected = state.selectedLocationId === loc.id;
        const dev = state.devices.find((d) => d.id === loc.deviceId);

        const marker = window.L.circleMarker([loc.lat, loc.lng], {
          radius: isSelected ? 10 : isLatest ? 8 : 5,
          color: '#ffffff',
          weight: isSelected ? 3 : 2,
          fillColor: color,
          fillOpacity: isLatest || isSelected ? 0.98 : 0.75
        });

        const popupHtml = `
          <div style="font-family: Inter, sans-serif; min-width: 190px; color: #0f172a;">
            <div style="font-weight: 700; font-size: 13px;">${escapeHtml(dev ? dev.name : loc.phone)}</div>
            <div style="font-family: monospace; font-size: 12px; color: #047857;">${escapeHtml(loc.phone)}</div>
            <div style="margin-top: 5px; font-family: monospace; font-size: 11.5px;">${loc.lat.toFixed(6)}, ${loc.lng.toFixed(6)}</div>
            ${loc.note ? `<div style="font-size: 11.5px; margin-top: 3px;">${escapeHtml(loc.note)}</div>` : ''}
            <div style="font-size: 11px; color: #475569; margin-top: 4px;">${escapeHtml(formatTimestamp(loc.timestamp))}</div>
            <a href="${googleMapsUrl(loc.lat, loc.lng)}" target="_blank" rel="noopener noreferrer"
               style="display: inline-block; margin-top: 6px; font-size: 11.5px; font-weight: 600; color: #0284c7;">
               Open in Google Maps ↗
            </a>
          </div>
        `;

        marker.bindPopup(popupHtml);
        marker.on('click', () => {
          state.selectedLocationId = loc.id;
          renderLogsTable();
          renderHudAndLinks();
        });
        marker.addTo(state.leafletOverlayGroup);
        if (isSelected && loc.accuracy && loc.accuracy > 0) {
          window.L.circle([loc.lat, loc.lng], {
            radius: loc.accuracy,
            color: loc.accuracy > 150 ? '#f59e0b' : color,
            weight: 1,
            fillColor: loc.accuracy > 150 ? '#f59e0b' : color,
            fillOpacity: 0.1
          }).addTo(state.leafletOverlayGroup);
        }
        if (isSelected) {
          marker.openPopup();
        }
        bounds.push([loc.lat, loc.lng]);
      });
    }

    if (fitBounds && bounds.length > 0) {
      if (bounds.length === 1) {
        state.leafletMap.setView(bounds[0], 15);
      } else {
        state.leafletMap.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
      }
    }
  }

  function renderGoogleSdkMarkers(visibleLocs, fitBounds) {
    state.googleMarkers.forEach((m) => m.setMap(null));
    state.googlePolylines.forEach((p) => p.setMap(null));
    state.googleCircles.forEach((c) => c.setMap(null));
    state.googleMarkers = [];
    state.googlePolylines = [];
    state.googleCircles = [];

    const bounds = new window.google.maps.LatLngBounds();
    const byDevice = new Map();
    for (const loc of visibleLocs) {
      if (!byDevice.has(loc.deviceId)) byDevice.set(loc.deviceId, []);
      byDevice.get(loc.deviceId).push(loc);
    }

    for (const [deviceId, list] of byDevice.entries()) {
      const sorted = [...list].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
      const color = getDeviceColor(deviceId);

      if (sorted.length > 1) {
        const line = new window.google.maps.Polyline({
          path: sorted.map((l) => ({ lat: l.lat, lng: l.lng })),
          strokeColor: color,
          strokeOpacity: 0.8,
          strokeWeight: 3,
          map: state.googleMap
        });
        state.googlePolylines.push(line);
      }

      sorted.forEach((loc) => {
        const dev = state.devices.find((d) => d.id === loc.deviceId);
        const pos = { lat: loc.lat, lng: loc.lng };
        const marker = new window.google.maps.Marker({
          position: pos,
          map: state.googleMap,
          title: `${loc.phone} (${loc.lat}, ${loc.lng})`
        });

        marker.addListener('click', () => {
          state.selectedLocationId = loc.id;
          renderLogsTable();
          renderHudAndLinks();
          state.googleInfoWindow.setContent(`
            <div style="color:#0f172a;font-family:Inter,sans-serif;">
              <strong>${escapeHtml(dev ? dev.name : loc.phone)}</strong><br/>
              <code>${escapeHtml(loc.phone)}</code><br/>
              <span>${loc.lat.toFixed(6)}, ${loc.lng.toFixed(6)}</span><br/>
              <a href="${googleMapsUrl(loc.lat, loc.lng)}" target="_blank" rel="noopener noreferrer">Open in Google Maps ↗</a>
            </div>
          `);
          state.googleInfoWindow.open(state.googleMap, marker);
        });

        state.googleMarkers.push(marker);
        if (state.selectedLocationId === loc.id && loc.accuracy && loc.accuracy > 0) {
          const circle = new window.google.maps.Circle({
            map: state.googleMap,
            center: pos,
            radius: loc.accuracy,
            strokeColor: loc.accuracy > 150 ? '#f59e0b' : color,
            strokeOpacity: 0.6,
            strokeWeight: 1,
            fillColor: loc.accuracy > 150 ? '#f59e0b' : color,
            fillOpacity: 0.1
          });
          state.googleCircles.push(circle);
        }
        bounds.extend(pos);
      });
    }

    if (fitBounds && visibleLocs.length > 0) {
      if (visibleLocs.length === 1) {
        state.googleMap.setCenter({ lat: visibleLocs[0].lat, lng: visibleLocs[0].lng });
        state.googleMap.setZoom(15);
      } else {
        state.googleMap.fitBounds(bounds);
      }
    }
  }

  function focusLocationOnMap(locId) {
    const loc = state.locations.find((l) => l.id === locId);
    if (!loc) return;
    state.selectedLocationId = loc.id;
    renderLogsTable();
    renderHudAndLinks();

    if (state.mapMode === 'google-embed') return;

    if (state.settings.googleMapsApiKey && state.googleMap) {
      state.googleMap.panTo({ lat: loc.lat, lng: loc.lng });
      state.googleMap.setZoom(16);
    } else if (state.leafletMap) {
      state.leafletMap.setView([loc.lat, loc.lng], 16, { animate: true });
      renderMapMarkers(false);
    }
  }

  // ---------- Modals & Exports ----------
  function openModal(id) {
    document.getElementById(id).classList.remove('hidden');
  }

  function closeModal(id) {
    document.getElementById(id).classList.add('hidden');
  }

  function exportLogs(format) {
    const rows = getFilteredLocations();
    if (rows.length === 0) {
      showToast('No location logs to export.', true);
      return;
    }

    let content = '';
    let mime = 'application/json';
    let ext = 'json';

    if (format === 'csv') {
      mime = 'text/csv';
      ext = 'csv';
      const header = ['timestamp', 'phone', 'lat', 'lng', 'speed_kmh', 'battery_pct', 'source', 'note', 'google_maps_url'];
      const csvRows = rows.map((r) => [
        r.timestamp,
        r.phone,
        r.lat,
        r.lng,
        r.speed ?? '',
        r.battery ?? '',
        r.source ?? '',
        `"${String(r.note || '').replace(/"/g, '""')}"`,
        googleMapsUrl(r.lat, r.lng)
      ].join(','));
      content = [header.join(','), ...csvRows].join('\n');
    } else {
      content = JSON.stringify(rows, null, 2);
    }

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ongro-gps-logs.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${rows.length} location log(s) as ${ext.toUpperCase()}.`);
  }

  // ---------- Event Binding ----------
  function bindEvents() {
    // Register SMS GPS device (SMS number only required)
    document.getElementById('registerDeviceForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const phoneEl = document.getElementById('smsNumberInput');
      const nameEl = document.getElementById('deviceNameInput');
      const notesEl = document.getElementById('deviceNotesInput');
      try {
        const device = await registerSmsDevice(phoneEl.value, nameEl.value, notesEl.value);
        phoneEl.value = '';
        nameEl.value = '';
        notesEl.value = '';
        state.selectedDeviceId = device.id;
        renderAll();
        showToast(`Registered SMS GPS ${device.phone}`);
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Device search & Show All
    document.getElementById('deviceSearchInput').addEventListener('input', renderDevices);
    document.getElementById('showAllDevicesBtn').addEventListener('click', () => {
      state.selectedDeviceId = null;
      state.selectedLocationId = null;
      renderAll();
    });

    // Device list click & delete
    document.getElementById('deviceList').addEventListener('click', async (e) => {
      const delBtn = e.target.closest('[data-delete-device]');
      if (delBtn) {
        e.stopPropagation();
        const deviceId = delBtn.getAttribute('data-delete-device');
        const dev = state.devices.find((d) => d.id === deviceId);
        if (!confirm(`Delete SMS GPS number ${dev ? dev.phone : ''} and its location logs?`)) return;
        try {
          await deleteSmsDevice(deviceId);
          renderAll();
          showToast(`Deleted SMS GPS ${dev ? dev.phone : ''}`);
        } catch (err) {
          showToast(err.message, true);
        }
        return;
      }

      const card = e.target.closest('[data-device-id]');
      if (card) {
        const deviceId = card.getAttribute('data-device-id');
        state.selectedDeviceId = state.selectedDeviceId === deviceId ? null : deviceId;
        const latest = state.locations.find((l) => l.deviceId === state.selectedDeviceId);
        state.selectedLocationId = latest ? latest.id : null;
        renderAll();
      }
    });

    // Logs search, clear filter, row click, delete log
    document.getElementById('logSearchInput').addEventListener('input', () => {
      renderLogsTable();
      renderMapMarkers(false);
    });

    document.getElementById('clearLogFilterBtn').addEventListener('click', () => {
      state.selectedDeviceId = null;
      renderAll();
    });

    document.getElementById('logsTableBody').addEventListener('click', async (e) => {
      const delBtn = e.target.closest('[data-delete-log]');
      if (delBtn) {
        e.stopPropagation();
        const locId = delBtn.getAttribute('data-delete-log');
        try {
          await deleteLocationLog(locId);
          renderAll();
          showToast('Deleted location log.');
        } catch (err) {
          showToast(err.message, true);
        }
        return;
      }

      const locateBtn = e.target.closest('[data-locate-id]');
      if (locateBtn) {
        e.stopPropagation();
        focusLocationOnMap(locateBtn.getAttribute('data-locate-id'));
        return;
      }

      const row = e.target.closest('[data-log-id]');
      if (row) {
        focusLocationOnMap(row.getAttribute('data-log-id'));
      }
    });

    // Map controls
    document.querySelectorAll('[data-map-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-map-mode]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.mapMode = btn.getAttribute('data-map-mode');
        ensureMapEngine();
      });
    });

    document.getElementById('tileLayerSelect').addEventListener('change', (e) => {
      state.tileStyle = e.target.value;
      applyLeafletTileLayer();
    });

    document.getElementById('fitBoundsBtn').addEventListener('click', () => renderMapMarkers(true));

    document.getElementById('pingMyGpsBtn').addEventListener('click', async () => {
      const targetDevice = state.devices.find((d) => d.id === state.selectedDeviceId) || state.devices[0];
      if (!targetDevice) {
        showToast('Register an SMS GPS number first before pinging.', true);
        return;
      }
      const btn = document.getElementById('pingMyGpsBtn');
      const prevLabel = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Locking GPS...';
      try {
        const position = await getHighAccuracyGpsPosition((best) => {
          const acc = Math.round(best.coords.accuracy || 0);
          btn.textContent = acc > 30 ? `Refining GPS (±${acc}m)...` : `Locked (±${acc}m)`;
        });
        const gps = formatGpsSmsPayload(position);
        const accMeters = typeof gps.accuracy === 'number' ? Math.round(gps.accuracy) : null;
        const note = accMeters !== null
          ? `Live High-Accuracy GPS (±${accMeters}m)`
          : 'Live High-Accuracy GPS';
        const result = await sendSmsWebhook(targetDevice.phone, gps.smsText, note);
        state.selectedDeviceId = result.device.id;
        state.selectedLocationId = result.location.id;
        renderAll();
        focusLocationOnMap(result.location.id);
        if (accMeters !== null && accMeters > 150) {
          showToast(`Approximate fix (±${accMeters}m — cell/Wi-Fi fallback). Enable "Precise Location" on your phone & step near open sky for exact GPS.`, true);
        } else {
          showToast(`Logged exact GPS (±${accMeters ?? '?'}m) for ${result.device.phone}`);
        }
      } catch (err) {
        showToast(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = prevLabel;
      }
    });

    // Exports
    document.getElementById('exportCsvBtn').addEventListener('click', () => exportLogs('csv'));
    document.getElementById('exportJsonBtn').addEventListener('click', () => exportLogs('json'));

    // Modal triggers & closers
    document.getElementById('openApiHubBtn').addEventListener('click', () => {
      renderApiHub();
      openModal('apiHubModal');
    });

    document.getElementById('openSimulatorBtn').addEventListener('click', () => {
      renderSimulatorOptions();
      if (state.selectedDeviceId) {
        const dev = state.devices.find((d) => d.id === state.selectedDeviceId);
        if (dev) {
          document.getElementById('simPhoneSelect').value = dev.phone;
          document.getElementById('simPhoneInput').value = dev.phone;
        }
      } else if (state.devices[0]) {
        document.getElementById('simPhoneInput').value = state.devices[0].phone;
      }
      document.getElementById('simResponseBox').classList.add('hidden');
      updateSmsAppLink();
      openModal('simulatorModal');
    });

    document.getElementById('openSettingsBtn').addEventListener('click', () => {
      populateSettingsForm();
      openModal('settingsModal');
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
    });

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });

    // API Hub copy & tabs
    document.getElementById('copyBaseUrlBtn').addEventListener('click', () => {
      copyText(document.getElementById('apiBaseUrlText').textContent, 'Base API URL copied');
    });
    document.getElementById('copyApiKeyBtn').addEventListener('click', () => {
      copyText(document.getElementById('apiKeyText').textContent, 'API Key copied');
    });
    document.getElementById('rotateApiKeyBtn').addEventListener('click', async () => {
      try {
        await saveSettings({ rotateApiKey: true });
        showToast('API key rotated.');
      } catch (err) {
        showToast(err.message, true);
      }
    });

    document.querySelectorAll('[data-snippet]').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('[data-snippet]').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        state.activeSnippet = tab.getAttribute('data-snippet');
        renderApiHub();
      });
    });

    document.getElementById('copySnippetBtn').addEventListener('click', () => {
      copyText(document.getElementById('snippetCodeBlock').textContent, 'Integration snippet copied');
    });

    // Simulator form
    document.getElementById('simPhoneSelect').addEventListener('change', (e) => {
      if (e.target.value) {
        document.getElementById('simPhoneInput').value = e.target.value;
      }
      updateSmsAppLink();
    });

    document.getElementById('simPhoneInput').addEventListener('input', updateSmsAppLink);
    document.getElementById('simSmsBody').addEventListener('input', updateSmsAppLink);

    document.getElementById('useLiveGpsChip').addEventListener('click', async () => {
      const chip = document.getElementById('useLiveGpsChip');
      const prev = chip.textContent;
      chip.disabled = true;
      chip.textContent = 'Locking GPS...';
      try {
        const position = await getHighAccuracyGpsPosition((best) => {
          const acc = Math.round(best.coords.accuracy || 0);
          chip.textContent = acc > 30 ? `Refining (±${acc}m)...` : `Locked (±${acc}m)`;
        });
        const gps = formatGpsSmsPayload(position);
        const accMeters = typeof gps.accuracy === 'number' ? Math.round(gps.accuracy) : null;
        document.getElementById('simSmsBody').value = gps.smsText;
        const noteInput = document.getElementById('simNoteInput');
        if (!noteInput.value.trim() && accMeters !== null) {
          noteInput.value = `Live High-Accuracy GPS (±${accMeters}m)`;
        }
        updateSmsAppLink();
        if (accMeters !== null && accMeters > 150) {
          showToast(`Approximate fix (±${accMeters}m). Enable "Precise Location" on your phone & move near sky for exact GPS.`, true);
        } else {
          showToast(`Acquired exact GPS (±${accMeters ?? '?'}m)`);
        }
      } catch (err) {
        showToast(err.message, true);
      } finally {
        chip.disabled = false;
        chip.textContent = prev;
      }
    });

    document.querySelectorAll('[data-sms-preset]').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.getElementById('simSmsBody').value = chip.getAttribute('data-sms-preset');
        updateSmsAppLink();
      });
    });

    document.getElementById('simulatorForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const phone = document.getElementById('simPhoneInput').value;
      const body = document.getElementById('simSmsBody').value;
      const note = document.getElementById('simNoteInput').value;
      const resBox = document.getElementById('simResponseBox');
      try {
        const result = await sendSmsWebhook(phone, body, note);
        resBox.textContent = JSON.stringify(result, null, 2);
        resBox.classList.remove('hidden');
        state.selectedDeviceId = result.device.id;
        state.selectedLocationId = result.location.id;
        renderAll();
        focusLocationOnMap(result.location.id);
        showToast(`GPS location logged for ${result.device.phone}`);
      } catch (err) {
        resBox.textContent = JSON.stringify({ ok: false, error: err.message }, null, 2);
        resBox.classList.remove('hidden');
        showToast(err.message, true);
      }
    });

    // Settings form
    document.getElementById('settingsForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await saveSettings({
          googleMapsApiKey: document.getElementById('googleMapsKeyInput').value.trim(),
          autoRegisterSms: document.getElementById('autoRegisterSmsToggle').checked,
          requireApiKey: document.getElementById('requireApiKeyToggle').checked
        });
        closeModal('settingsModal');
        showToast('Settings saved.');
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  // Periodic background poll when connected to live REST API
  setInterval(async () => {
    if (!state.apiOnline) return;
    try {
      const prevCount = state.locations.length;
      const prevDevCount = state.devices.length;
      await syncFromBackend();
      if (state.locations.length !== prevCount || state.devices.length !== prevDevCount) {
        renderAll();
      }
    } catch (_) {}
  }, 8000);

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    loadInitialData();
  });
})();
