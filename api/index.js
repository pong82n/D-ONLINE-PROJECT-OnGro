const crypto = require('crypto');
const {
  readStore,
  writeStore,
  normalizePhone,
  isValidCoordinate,
  parseSmsPayload,
  generateId
} = require('../lib/store');

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key');
  res.end(JSON.stringify(payload));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'object') {
      return resolve(req.body);
    }
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      const contentType = (req.headers['content-type'] || '').toLowerCase();
      if (contentType.includes('application/x-www-form-urlencoded')) {
        const params = new URLSearchParams(raw);
        const obj = {};
        for (const [k, v] of params.entries()) obj[k] = v;
        return resolve(obj);
      }
      try {
        resolve(JSON.parse(raw));
      } catch (_) {
        resolve({ rawText: raw });
      }
    });
    req.on('error', reject);
  });
}

function checkAuth(req, store) {
  if (!store.settings.requireApiKey) return true;
  const headerKey = req.headers['x-api-key'] || '';
  const authHeader = req.headers['authorization'] || '';
  const bearerKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const candidate = headerKey || bearerKey;
  return candidate && candidate === store.settings.apiKey;
}

function findOrCreateDevice(store, phone, name, autoRegister) {
  let device = store.devices.find((d) => d.phone === phone);
  if (!device && autoRegister) {
    device = {
      id: generateId('dev'),
      phone,
      name: name || `SMS Device ${phone.slice(-4)}`,
      notes: 'Auto-registered via SMS/API',
      createdAt: new Date().toISOString(),
      lastSeenAt: null,
      status: 'active'
    };
    store.devices.unshift(device);
  }
  return device;
}

async function handleApiRequest(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const rewritePath = reqUrl.searchParams.get('__path');
  const pathname = rewritePath
    ? `/api/${rewritePath.replace(/^\/+|\/+$/g, '')}`
    : (reqUrl.pathname.replace(/\/+$/, '') || '/');
  const store = readStore();

  // Public health check
  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      service: 'OnGro GPS API',
      devicesCount: store.devices.length,
      locationsCount: store.locations.length,
      timestamp: new Date().toISOString()
    });
  }

  // Settings endpoint
  if (pathname === '/api/settings') {
    if (req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        settings: store.settings
      });
    }
    if (req.method === 'POST' || req.method === 'PUT') {
      const body = await parseBody(req);
      if (typeof body.requireApiKey === 'boolean') {
        store.settings.requireApiKey = body.requireApiKey;
      }
      if (typeof body.autoRegisterSms === 'boolean') {
        store.settings.autoRegisterSms = body.autoRegisterSms;
      }
      if (typeof body.googleMapsApiKey === 'string') {
        store.settings.googleMapsApiKey = body.googleMapsApiKey.trim();
      }
      if (body.rotateApiKey === true) {
        store.settings.apiKey = `ongro_${crypto.randomBytes(12).toString('hex')}`;
      }
      writeStore(store);
      return sendJson(res, 200, { ok: true, settings: store.settings });
    }
  }

  // Protected / Integration endpoints
  if (!checkAuth(req, store)) {
    return sendJson(res, 401, {
      ok: false,
      error: 'Unauthorized: invalid or missing X-API-Key header.'
    });
  }

  // DEVICES: GET, POST, DELETE
  if (pathname === '/api/devices') {
    if (req.method === 'GET') {
      return sendJson(res, 200, { ok: true, devices: store.devices });
    }
    if (req.method === 'POST') {
      const body = await parseBody(req);
      const phone = normalizePhone(body.phone || body.smsNumber || body.number || '');
      if (!phone) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Valid SMS phone number is required (7 to 15 digits, e.g., +639171234567).'
        });
      }
      const existing = store.devices.find((d) => d.phone === phone);
      if (existing) {
        return sendJson(res, 409, {
          ok: false,
          error: `SMS number ${phone} is already registered.`,
          device: existing
        });
      }
      const device = {
        id: generateId('dev'),
        phone,
        name: (body.name || '').trim() || `GPS ${phone}`,
        notes: (body.notes || '').trim(),
        createdAt: new Date().toISOString(),
        lastSeenAt: null,
        status: 'waiting'
      };
      store.devices.unshift(device);
      writeStore(store);
      return sendJson(res, 201, { ok: true, device });
    }
    if (req.method === 'DELETE') {
      const phoneParam = normalizePhone(reqUrl.searchParams.get('phone') || '');
      if (!phoneParam) {
        return sendJson(res, 400, { ok: false, error: 'Provide device id in path or ?phone= query.' });
      }
      const before = store.devices.length;
      const target = store.devices.find((d) => d.phone === phoneParam);
      store.devices = store.devices.filter((d) => d.phone !== phoneParam);
      if (target && reqUrl.searchParams.get('deleteLogs') === 'true') {
        store.locations = store.locations.filter((l) => l.deviceId !== target.id);
      }
      if (store.devices.length === before) {
        return sendJson(res, 404, { ok: false, error: 'SMS GPS device not found.' });
      }
      writeStore(store);
      return sendJson(res, 200, { ok: true, deletedPhone: phoneParam });
    }
  }

  // DELETE /api/devices/:id
  if (pathname.startsWith('/api/devices/') && req.method === 'DELETE') {
    const deviceId = pathname.slice('/api/devices/'.length);
    const target = store.devices.find((d) => d.id === deviceId);
    if (!target) {
      return sendJson(res, 404, { ok: false, error: 'Device not found.' });
    }
    store.devices = store.devices.filter((d) => d.id !== deviceId);
    if (reqUrl.searchParams.get('deleteLogs') !== 'false') {
      store.locations = store.locations.filter((l) => l.deviceId !== deviceId);
    }
    writeStore(store);
    return sendJson(res, 200, { ok: true, deletedId: deviceId, phone: target.phone });
  }

  // LOCATIONS: GET, POST, DELETE
  if (pathname === '/api/locations') {
    if (req.method === 'GET') {
      const deviceId = reqUrl.searchParams.get('deviceId');
      const phone = normalizePhone(reqUrl.searchParams.get('phone') || '');
      const limit = parseInt(reqUrl.searchParams.get('limit') || '200', 10);
      let items = [...store.locations];
      if (deviceId) items = items.filter((l) => l.deviceId === deviceId);
      if (phone) items = items.filter((l) => l.phone === phone);
      items.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
      return sendJson(res, 200, {
        ok: true,
        locations: items.slice(0, Number.isFinite(limit) ? limit : 200)
      });
    }

    if (req.method === 'POST') {
      const body = await parseBody(req);
      const phone = normalizePhone(body.phone || body.smsNumber || body.From || '');
      const lat = typeof body.lat === 'string' ? parseFloat(body.lat) : body.lat;
      const rawLng = body.lng !== undefined ? body.lng : body.lon;
      const lng = typeof rawLng === 'string' ? parseFloat(rawLng) : rawLng;

      if (!phone) {
        return sendJson(res, 400, { ok: false, error: 'Valid phone / SMS number is required.' });
      }
      if (!isValidCoordinate(lat, lng)) {
        return sendJson(res, 400, { ok: false, error: 'Valid numeric lat (-90..90) and lng (-180..180) are required.' });
      }

      const device = findOrCreateDevice(store, phone, body.deviceName, store.settings.autoRegisterSms);
      if (!device) {
        return sendJson(res, 404, {
          ok: false,
          error: `Device with SMS number ${phone} is not registered and autoRegisterSms is disabled.`
        });
      }

      const timestamp = body.timestamp ? new Date(body.timestamp).toISOString() : new Date().toISOString();
      const entry = {
        id: generateId('loc'),
        deviceId: device.id,
        phone: device.phone,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        speed: body.speed !== undefined && body.speed !== null ? Number(body.speed) : null,
        battery: body.battery !== undefined && body.battery !== null ? Number(body.battery) : null,
        accuracy: body.accuracy !== undefined && body.accuracy !== null ? Number(body.accuracy) : null,
        source: body.source || 'REST API',
        rawSms: body.rawSms || `API lat:${lat.toFixed(6)} lng:${lng.toFixed(6)}`,
        note: (body.note || '').trim(),
        timestamp
      };

      device.lastSeenAt = timestamp;
      device.status = 'active';
      store.locations.unshift(entry);
      writeStore(store);

      return sendJson(res, 201, {
        ok: true,
        location: entry,
        googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${entry.lat},${entry.lng}`
      });
    }
  }

  if (pathname.startsWith('/api/locations/') && req.method === 'DELETE') {
    const locId = pathname.slice('/api/locations/'.length);
    const before = store.locations.length;
    store.locations = store.locations.filter((l) => l.id !== locId);
    if (store.locations.length === before) {
      return sendJson(res, 404, { ok: false, error: 'Location log not found.' });
    }
    writeStore(store);
    return sendJson(res, 200, { ok: true, deletedId: locId });
  }

  // UNIVERSAL SMS WEBHOOK: accepts Twilio (From/Body), JSON (phone/message/text), or raw SMS text
  if (pathname === '/api/sms/webhook' && req.method === 'POST') {
    const body = await parseBody(req);
    const phone = normalizePhone(body.phone || body.from || body.From || body.sender || body.smsNumber || '');
    const smsText = body.message || body.body || body.Body || body.text || body.sms || body.rawText || '';

    if (!phone) {
      return sendJson(res, 400, {
        ok: false,
        error: 'Missing sender SMS number (provide "phone", "from", or Twilio "From").'
      });
    }

    const parsed = parseSmsPayload(smsText);
    if (!parsed) {
      return sendJson(res, 422, {
        ok: false,
        error: 'Could not extract GPS coordinates from SMS body. Expected formats like "lat:14.5995 lng:120.9842", "14.5995, 120.9842", or a Google Maps URL.',
        receivedText: smsText
      });
    }

    const device = findOrCreateDevice(store, phone, body.deviceName, store.settings.autoRegisterSms);
    if (!device) {
      return sendJson(res, 404, {
        ok: false,
        error: `SMS number ${phone} is not registered.`
      });
    }

    const timestamp = new Date().toISOString();
    const entry = {
      id: generateId('loc'),
      deviceId: device.id,
      phone: device.phone,
      lat: parsed.lat,
      lng: parsed.lng,
      speed: parsed.speed,
      battery: parsed.battery,
      accuracy: parsed.accuracy,
      source: 'SMS Webhook',
      rawSms: smsText.trim(),
      note: (body.note || '').trim(),
      timestamp
    };

    device.lastSeenAt = timestamp;
    device.status = 'active';
    store.locations.unshift(entry);
    writeStore(store);

    return sendJson(res, 201, {
      ok: true,
      parsed,
      device,
      location: entry,
      googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${entry.lat},${entry.lng}`
    });
  }

  return sendJson(res, 404, { ok: false, error: `Unknown API route: ${req.method} ${pathname}` });
}

module.exports = handleApiRequest;
