const istOffset = 5.5 * 60 * 60 * 1000;

function programmeDay(now = Date.now()) {
  return new Date(now + istOffset).toISOString().slice(0, 10);
}

function reminderStart(event) {
  const midnight = Date.parse(event.date + 'T00:00:00+05:30');
  const morning = Date.parse(event.date + 'T08:00:00+05:30');
  const beforeStart = Date.parse(event.date + 'T' + event.time + '+05:30') - 60 * 60 * 1000;
  return Math.max(midnight, Math.min(morning, beforeStart));
}

function pushEndpoint(value) {
  if (typeof value !== 'string' || value.length > 2000) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  const host = url.hostname;
  const known = ['fcm.googleapis.com', 'android.googleapis.com', 'updates.push.services.mozilla.com'].includes(host) ||
    host.endsWith('.push.apple.com') || host.endsWith('.notify.windows.com');
  if (url.protocol !== 'https:' || !known || url.username || url.password || url.port || url.hash || url.pathname === '/') return null;
  return url.href;
}

function pushSubscription(body) {
  const endpoint = pushEndpoint(body.endpoint);
  const { p256dh, auth } = body.keys || {};
  if (!endpoint || typeof p256dh !== 'string' || typeof auth !== 'string' ||
    !/^[A-Za-z0-9_-]{87}$/.test(p256dh) || !/^[A-Za-z0-9_-]{22}$/.test(auth) ||
    Buffer.from(p256dh, 'base64url')[0] !== 4) return null;
  return { endpoint, keys: { p256dh, auth } };
}

module.exports = { programmeDay, reminderStart, pushEndpoint, pushSubscription };
