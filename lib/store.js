const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LOCAL_STORE_PATH = path.join(process.cwd(), 'data', 'store.json');
const TMP_STORE_PATH = '/tmp/ongro-store.json';

function getStorePath() {
  if (process.env.VERCEL) {
    return TMP_STORE_PATH;
  }
  return LOCAL_STORE_PATH;
}

function defaultSeedData() {
  const now = Date.now();
  const device1 = {
    id: 'dev_sms_01',
    phone: '+639171048821',
    name: 'Unit 01 — Field Van',
    notes: 'SMS Tracker TK103',
    createdAt: new Date(now - 86400000 * 3).toISOString(),
    lastSeenAt: new Date(now - 1000 * 60 * 14).toISOString(),
    status: 'active'
  };
  const device2 = {
    id: 'dev_sms_02',
    phone: '+639185529044',
    name: 'Unit 02 — Courier Bike',
    notes: 'SMS Mini GPS',
    createdAt: new Date(now - 86400000 * 1).toISOString(),
    lastSeenAt: new Date(now - 1000 * 60 * 42).toISOString(),
    status: 'active'
  };

  return {
    settings: {
      apiKey: 'ongro_live_demo_key_2026',
      requireApiKey: false,
      autoRegisterSms: true,
      googleMapsApiKey: ''
    },
    devices: [device1, device2],
    locations: [
      {
        id: 'loc_seed_01',
        deviceId: device1.id,
        phone: device1.phone,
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
        deviceId: device1.id,
        phone: device1.phone,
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
        deviceId: device1.id,
        phone: device1.phone,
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
        deviceId: device2.id,
        phone: device2.phone,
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

function readStore() {
  const storePath = getStorePath();
  try {
    if (!fs.existsSync(storePath)) {
      const seed = defaultSeedData();
      writeStore(seed);
      return seed;
    }
    const raw = fs.readFileSync(storePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed.devices || !parsed.locations || !parsed.settings) {
      throw new Error('Invalid store structure');
    }
    return parsed;
  } catch (err) {
    const seed = defaultSeedData();
    try {
      writeStore(seed);
    } catch (_) {
      // Ignore write failures in constrained read-only environments
    }
    return seed;
  }
}

function writeStore(data) {
  const storePath = getStorePath();
  const dir = path.dirname(storePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(storePath, JSON.stringify(data, null, 2), 'utf8');
}

function normalizePhone(input) {
  if (!input || typeof input !== 'string') return '';
  const trimmed = input.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return '';
  return (hasPlus ? '+' : '+') + digits;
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

/**
 * Parses raw SMS text from common GPS trackers, Google Maps links,
 * or simple "lat, lng" messages into structured coordinates + telemetry.
 */
function parseSmsPayload(text) {
  if (!text || typeof text !== 'string') return null;
  const cleaned = text.trim();

  let lat = null;
  let lng = null;

  // 1. Google Maps URL formats: ?q=14.5995,120.9842 or ?q=loc:14.5995,120.9842 or @14.5995,120.9842
  const mapsMatch = cleaned.match(/(?:[?&](?:q|query|ll)=|@)(?:loc:)?(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/i);
  if (mapsMatch) {
    lat = parseFloat(mapsMatch[1]);
    lng = parseFloat(mapsMatch[2]);
  }

  // 2. Labeled coordinates: lat:14.5995 lng:120.9842 / lat=14.5995 long=120.9842
  if (lat === null || lng === null) {
    const latMatch = cleaned.match(/\b(?:lat|latitude)\s*[:=]\s*(-?\d{1,3}(?:\.\d+)?)/i);
    const lngMatch = cleaned.match(/\b(?:lng|lon|long|longitude)\s*[:=]\s*(-?\d{1,3}(?:\.\d+)?)/i);
    if (latMatch && lngMatch) {
      lat = parseFloat(latMatch[1]);
      lng = parseFloat(lngMatch[1]);
    }
  }

  // 3. Bare pair anywhere in text: "14.5995, 120.9842"
  if (lat === null || lng === null) {
    const pairMatch = cleaned.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
    if (pairMatch) {
      lat = parseFloat(pairMatch[1]);
      lng = parseFloat(pairMatch[2]);
    }
  }

  if (!isValidCoordinate(lat, lng)) {
    return null;
  }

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

function generateId(prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

module.exports = {
  readStore,
  writeStore,
  normalizePhone,
  isValidCoordinate,
  parseSmsPayload,
  generateId
};
