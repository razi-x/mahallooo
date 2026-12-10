const http = require('node:http');
const { DatabaseSync } = require('node:sqlite');
const { randomBytes, scrypt, scryptSync, timingSafeEqual } = require('node:crypto');
const { readFileSync, mkdirSync, statSync, createReadStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const { AsyncLocalStorage } = require('node:async_hooks');
const { parse } = require('csv-parse/sync');
const { readSheet } = require('read-excel-file/node');
const QRCode = require('qrcode');
const webPush = require('web-push');
const { programmeDay, reminderStart, pushEndpoint, pushSubscription } = require('./reminders');
const scryptAsync = promisify(scrypt);
const householdDetails = 'name address ward contact phone finance zakat';
const memberDetails = 'name age gender relation phone blood occupation marital study';
const studyLevels = ['school', 'higherSecondary', 'vocational', 'undergraduate', 'postgraduate', 'notStudying', 'other'];
const builtInFields = { home: householdDetails.split(' ').slice(1), member: memberDetails.split(' ').slice(1) };
const importColumns = ['number', 'name', 'password', 'ward', 'address', 'contact', 'phone', 'finance', 'zakat'];
const maxImportRows = 250;
const maxLibraryPdfBytes = 30_000_000;
const libraryCategories = ['dhikr', 'kitab', 'quran', 'other'];

const databasePath = process.env.MAHALLU_DB || path.join(__dirname, 'data', 'mahallu.sqlite');
if (databasePath !== ':memory:') mkdirSync(path.dirname(databasePath), { recursive: true });
const tenantContext = new AsyncLocalStorage();
const databases = new Map();
const platform = new DatabaseSync(databasePath === ':memory:' ? ':memory:' : databasePath + '.platform');
platform.exec(`
  PRAGMA foreign_keys=ON;
  PRAGMA journal_mode=WAL;
  PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS masjids(id TEXT PRIMARY KEY, name TEXT NOT NULL, admin_access INTEGER NOT NULL DEFAULT 1 CHECK(admin_access IN (0,1)), deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)));
  CREATE TABLE IF NOT EXISTS owner(id INTEGER PRIMARY KEY CHECK(id=1), username TEXT NOT NULL COLLATE NOCASE, password TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS owner_sessions(token TEXT PRIMARY KEY, masjid TEXT, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS app_appearance(id INTEGER PRIMARY KEY CHECK(id=1), settings TEXT NOT NULL, logo TEXT, logo_small TEXT, hero TEXT, revision TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS library_documents(
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, title_ml TEXT NOT NULL, category TEXT NOT NULL,
    description TEXT NOT NULL, pdf BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS push_identity(id INTEGER PRIMARY KEY CHECK(id=1), public_key TEXT NOT NULL, private_key TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS push_subscriptions(
    id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT UNIQUE NOT NULL, tenant TEXT NOT NULL, home_id INTEGER NOT NULL,
    subscription TEXT NOT NULL, language TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS push_by_household ON push_subscriptions(tenant,home_id);
  CREATE TABLE IF NOT EXISTS push_deliveries(
    subscription_id INTEGER NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
    programme_key TEXT NOT NULL, lease_until INTEGER NOT NULL, sent INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(subscription_id,programme_key)
  );
  INSERT OR IGNORE INTO app_appearance(id,settings,revision) VALUES (1,'{}','default');
  INSERT OR IGNORE INTO masjids(id,name) VALUES ('main','Mahallu');
`);
const registryAll = (sql, ...args) => platform.prepare(sql).all(...args);
const registryGet = (sql, ...args) => platform.prepare(sql).get(...args);
const registryRun = (sql, ...args) => platform.prepare(sql).run(...args);
const defaultAppearance = { name: 'Mahallu', primary: '#4e4197', background: '#f3f3f6', accent: '#eac887', captions: {} };
function appearance() {
  const row = registryGet('SELECT settings,logo IS NOT NULL AS hasLogo,hero IS NOT NULL AS hasHero,revision FROM app_appearance');
  return { ...defaultAppearance, ...JSON.parse(row.settings), hasLogo: !!row.hasLogo, hasHero: !!row.hasHero, revision: row.revision };
}
function contrastingText(hex) {
  const rgb = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 > .18 ? '#111111' : '#ffffff';
}
platformWrite(() => {
  const columns = registryAll('PRAGMA table_info(masjids)').map(column => column.name);
  if (!columns.includes('admin_access')) {
    platform.exec('ALTER TABLE masjids ADD COLUMN admin_access INTEGER NOT NULL DEFAULT 1 CHECK(admin_access IN (0,1))');
  }
  if (!columns.includes('deleted')) {
    platform.exec('ALTER TABLE masjids ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1))');
  }
});
const activeMasjid = id => registryGet('SELECT id,admin_access FROM masjids WHERE id=? AND deleted=0', id);
const adminAccess = id => activeMasjid(id)?.admin_access === 1;
if (!registryGet('SELECT id FROM push_identity')) {
  const keys = webPush.generateVAPIDKeys();
  registryRun('INSERT OR IGNORE INTO push_identity VALUES (1,?,?)', keys.publicKey, keys.privateKey);
}
const vapid = registryGet('SELECT public_key AS publicKey,private_key AS privateKey FROM push_identity');
const tenantDb = () => tenantContext.getStore().db;
const tenantId = () => tenantContext.getStore().id;
const inTenant = (id, action) => tenantContext.run({ id, db: openTenant(id) }, action);

function openTenant(id, credentials) {
  if (databases.has(id)) return databases.get(id);
  const file = id === 'main' || databasePath === ':memory:' ? databasePath : path.join(databasePath + '.masjids', id + '.sqlite');
  if (id !== 'main' && file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
PRAGMA foreign_keys=ON;
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS admins(id INTEGER PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, password TEXT);
CREATE TABLE IF NOT EXISTS homes(id INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE COLLATE NOCASE, username TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT NOT NULL, details TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS members(id INTEGER PRIMARY KEY, home_id INTEGER NOT NULL REFERENCES homes(id) ON DELETE CASCADE, details TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS custom_fields(id INTEGER PRIMARY KEY, target TEXT NOT NULL CHECK(target IN ('home','member')), details TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events_posts(id INTEGER PRIMARY KEY, details TEXT NOT NULL, poster TEXT);
CREATE TABLE IF NOT EXISTS food_tokens(id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES events_posts(id) ON DELETE CASCADE, home_id INTEGER NOT NULL REFERENCES homes(id) ON DELETE CASCADE, count INTEGER NOT NULL CHECK(count>0), submitted TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','verified','redeemed')), UNIQUE(event_id,home_id));
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, role TEXT NOT NULL, account_id INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS masjid_profile(id INTEGER PRIMARY KEY CHECK(id=1), details TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS hidden_fields(target TEXT NOT NULL, field TEXT NOT NULL, PRIMARY KEY(target,field));
CREATE TABLE IF NOT EXISTS donations(
 id INTEGER PRIMARY KEY, home_id INTEGER REFERENCES homes(id) ON DELETE SET NULL, event_id INTEGER REFERENCES events_posts(id) ON DELETE SET NULL,
 donor TEXT NOT NULL, programme TEXT NOT NULL, paise INTEGER NOT NULL CHECK(paise>0), reference TEXT NOT NULL,
 submitted TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','confirmed','rejected'))
);
CREATE TABLE IF NOT EXISTS message_threads(id INTEGER PRIMARY KEY, home_id INTEGER NOT NULL REFERENCES homes(id) ON DELETE CASCADE, subject TEXT NOT NULL, updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS message_replies(id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
 author TEXT NOT NULL CHECK(author IN ('admin','home')), message TEXT NOT NULL, sent TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS message_by_thread ON message_replies(thread_id,id);
`);
  tenantContext.run({ id, db }, () => initializeTenant(credentials));
  databases.set(id, db);
  return db;
}

function hash(password, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
function matches(password, saved) {
  return typeof password === 'string' && password.length <= 128 &&
    timingSafeEqual(Buffer.from(hash(password, saved.split(':')[0])), Buffer.from(saved));
}
const all = (sql, ...args) => tenantDb().prepare(sql).all(...args);
const get = (sql, ...args) => tenantDb().prepare(sql).get(...args);
const run = (sql, ...args) => tenantDb().prepare(sql).run(...args);
const packed = ({ details, ...row }) => ({ ...JSON.parse(details), ...row });
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const check = (ok, code = 'invalid') => { if (!ok) fail(code); };
const clean = (value, max = 150) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const required = value => { const result = clean(value); check(result); return result; };
const pick = (body, keys) => Object.fromEntries(keys.split(' ').map(key => [key, clean(body[key], key === 'description' || key === 'address' ? 3000 : 150)]));
function dateTime(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  const date = new Date(value + 'Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 16) === value;
}
const programmeEnd = event => Date.parse((event.endsAt || event.date + 'T23:59:59.999') + '+05:30');
const programmeEnded = (event, now = Date.now()) => event.kind === 'event' && programmeEnd(event) <= now;
const json = JSON.stringify;
const masjid = () => JSON.parse(get('SELECT details FROM masjid_profile WHERE id=1')?.details || '{}');
const sessionAge = 60 * 60 * 24 * 7;
const maxMasjidAdminSessions = 2;
function sessionCookie(req) {
  const match = /(?:^|;\s*)mahallu=(?:(main|owner|[a-f0-9]{24})\.)?([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
  return { scope: match?.[1] || 'main', token: match?.[2] || '' };
}
const cookie = (value, age) => `mahallu=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${process.env.MAHALLU_SECURE_COOKIE === '1' ? '; Secure' : ''}`;
const accountTable = role => role === 'admin' ? 'admins' : 'homes';
const attempts = new Map();

async function bodyOf(req, maxBytes = 6_000_000, sizeError = 'imageSize') {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) fail('invalid', 415);
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > maxBytes) fail(sizeError, 413);
    chunks.push(chunk);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString());
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {}
  fail('invalid');
}

function extras(body, target, previous = {}) {
  const values = body.extra || {};
  return Object.fromEntries(all('SELECT * FROM custom_fields WHERE target=?', target).map(packed).map(field => {
    const value = values[field.id];
    if (field.type === 'checkbox') return [field.id, value === true];
    const trimmed = clean(value, 500);
    if (field.type === 'select') check(!trimmed || field.options.includes(trimmed) || previous?.[field.id] === trimmed);
    return [field.id, trimmed];
  }));
}
const hiddenFields = target => all('SELECT field FROM hidden_fields WHERE target=? ORDER BY field', target).map(row => row.field);
function recordDetails(body, target, previous) {
  const details = pick(body, target === 'home' ? householdDetails : memberDetails);
  if (target === 'member' && !Object.hasOwn(body, 'study')) details.study = previous?.study || '';
  for (const field of hiddenFields(target)) details[field] = previous?.[field] || '';
  return details;
}
function visibleRecords(rows, hidden) {
  return rows.map(row => {
    const record = packed(row);
    for (const field of hidden) delete record[field];
    return record;
  });
}
function householdImportFields() {
  const hidden = hiddenFields('home');
  const builtIn = importColumns.filter(key => !hidden.includes(key)).map(key => ({ key, header: key }));
  const custom = all("SELECT * FROM custom_fields WHERE target='home' ORDER BY id").map(packed)
    .map(field => ({ ...field, key: 'extra_' + field.id, header: 'extra_' + field.id + ' - ' + field.label }));
  return [...builtIn, ...custom];
}
const csvHeader = value => /[",\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
function state(session) {
  const admin = session.role === 'admin';
  const id = session.account_id;
  const today = programmeDay();
  const hidden = { home: hiddenFields('home'), member: hiddenFields('member') };
  return {
    account: { role: session.role, id, username: session.username, tenant: tenantId(), owner: session.owner === true },
    appearance: appearance(),
    donations: admin ? all('SELECT * FROM donations ORDER BY id DESC') : all('SELECT * FROM donations WHERE home_id=? ORDER BY id DESC', id),
    threads: admin ? all('SELECT * FROM message_threads ORDER BY updated DESC,id DESC') :
      all('SELECT * FROM message_threads WHERE home_id=? ORDER BY updated DESC,id DESC', id),
    ...(admin ? {} : { library: libraryDocuments(), pushKey: vapid.publicKey }),
    masjid: masjid(),
    hiddenFields: hidden,
    homes: visibleRecords(admin ? all('SELECT id,number,username,details FROM homes ORDER BY number COLLATE NOCASE') : all('SELECT id,number,username,details FROM homes WHERE id=?', id), hidden.home),
    members: visibleRecords(admin ? all('SELECT * FROM members ORDER BY id') : all('SELECT * FROM members WHERE home_id=? ORDER BY id', id), hidden.member),
    fields: all('SELECT * FROM custom_fields ORDER BY id').map(packed),
    events: all('SELECT id,details,poster IS NOT NULL AS hasPoster FROM events_posts ORDER BY id DESC').map(packed)
      .filter(event => admin || event.published)
      .map(event => ({ ...event, ended: programmeEnded(event), today: event.kind === 'event' && event.date === today })),
    tokens: admin ? all('SELECT id,event_id,home_id,count,submitted,status FROM food_tokens ORDER BY submitted DESC,id DESC') :
      all('SELECT id,event_id,home_id,count,submitted,status FROM food_tokens WHERE home_id=? ORDER BY submitted DESC', id)
  };
}
function transaction(action) {
  const db = tenantDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

async function importHouseholds({ format, content }) {
  check(['csv', 'xlsx'].includes(format) && typeof content === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(content), 'importFile');
  const file = Buffer.from(content, 'base64');
  check(file.length <= 2_000_000, 'importSize');
  let rows;
  try {
    rows = format === 'xlsx' ? await readSheet(file, 1, { parseNumber: String }) :
      parse(new TextDecoder('utf-8', { fatal: true }).decode(file), { bom: true, relax_column_count_less: true });
  } catch {
    fail('importFile');
  }
  const [header = [], ...records] = rows;
  const schema = householdImportFields();
  const fieldByHeader = new Map(schema.map(field => [field.header.toLowerCase(), field]));
  const columns = header.map(value => String(value ?? '').trim().toLowerCase());
  check(['number', 'name', 'password'].every(key => columns.includes(key)) &&
    new Set(columns.filter(Boolean)).size === columns.filter(Boolean).length &&
    columns.every(key => !key || fieldByHeader.has(key)), 'importHeaders');
  const entries = [];
  const seen = new Set();
  for (const [index, cells] of records.entries()) {
    if (!cells.some(value => String(value ?? '').trim())) continue;
    const row = index + 2;
    try {
      check(!cells.some((value, column) => !columns[column] && String(value ?? '').trim()), 'importHeaders');
      const values = {};
      const extra = {};
      for (const [column, headerName] of columns.entries()) {
        const field = fieldByHeader.get(headerName);
        if (!field) continue;
        const value = String(cells[column] ?? '');
        if (!field.type) { values[field.key] = value; continue; }
        const trimmed = value.trim();
        if (field.type === 'checkbox') {
          const normalized = trimmed.toLowerCase();
          check(['', 'yes', 'no', 'true', 'false', '1', '0', 'അതെ', 'ഇല്ല'].includes(normalized), 'importCheckbox');
          extra[field.id] = ['yes', 'true', '1', 'അതെ'].includes(normalized);
        } else {
          check(field.type !== 'select' || !trimmed || field.options.includes(trimmed), 'importDropdown');
          check(trimmed.length <= 500, 'importText');
          extra[field.id] = trimmed;
        }
      }
      const number = values.number.trim();
      check(number && number.length <= 64 && values.name.trim() && values.name.trim().length <= 150, 'importRequired');
      check(values.password.trim().length >= 4 && values.password.length <= 128, 'passwordLength');
      const normalized = number.replace(/[A-Z]/g, character => character.toLowerCase());
      check(!seen.has(normalized), 'duplicate');
      seen.add(normalized);
      const details = pick(values, householdDetails);
      details.extra = extra;
      entries.push({ number, details, password: values.password, row });
    } catch (error) {
      throw Object.assign(error, { row });
    }
  }
  check(entries.length > 0, 'importEmpty');
  check(entries.length <= maxImportRows, 'importLimit');
  const collision = entry => get('SELECT id FROM homes WHERE number=? OR username=?', entry.number, entry.number);
  function checkCollisions() {
    const duplicate = entries.find(collision);
    if (duplicate) throw Object.assign(new Error('duplicate'), { status: 409, row: duplicate.row });
  }
  checkCollisions();
  for (const entry of entries) {
    const salt = randomBytes(16).toString('hex');
    entry.password = salt + ':' + (await scryptAsync(entry.password, salt, 64)).toString('hex');
  }
  transaction(() => {
    check(json(householdImportFields()) === json(schema), 'importHeaders');
    checkCollisions();
    const insert = tenantDb().prepare('INSERT INTO homes(number,username,password,details) VALUES (?,?,?,?)');
    for (const entry of entries) insert.run(entry.number, entry.number, entry.password, json(entry.details));
  });
  return entries.length;
}

function initializeTenant(credentials) {
 const db = tenantDb();
 transaction(() => {
  if (!all('PRAGMA table_info(food_tokens)').some(column => column.name === 'qr_key')) {
    db.exec('ALTER TABLE food_tokens ADD COLUMN qr_key TEXT');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS food_token_qr_key ON food_tokens(qr_key)');
  for (const token of all('SELECT id FROM food_tokens WHERE qr_key IS NULL')) {
    run('UPDATE food_tokens SET qr_key=? WHERE id=?', randomBytes(24).toString('hex'), token.id);
  }
  const admin = get('SELECT id FROM admins LIMIT 1');
  if (!admin) {
    if (tenantId() !== 'main' && !credentials) throw new Error('Masjid credentials are missing');
    run('INSERT INTO admins(username,password) VALUES (?,?)',
      credentials?.username || process.env.MAHALLU_ADMIN_USERNAME || 'paraladmin',
      hash(credentials?.password || process.env.MAHALLU_ADMIN_PASSWORD || '004776'));
    if (credentials) run('INSERT OR REPLACE INTO masjid_profile VALUES (1,?)', json({ name: credentials.name }));
  } else if (get('PRAGMA user_version').user_version === 0) {
    const original = get('SELECT id,password FROM admins WHERE username=?', 'paral');
    if (original && matches('4776', original.password) && !get('SELECT id FROM admins WHERE username=?', 'paraladmin')) {
      run('UPDATE admins SET username=?,password=? WHERE id=?', 'paraladmin', hash('004776'), original.id);
      run("DELETE FROM sessions WHERE role='admin' AND account_id=?", original.id);
    }
  }
  if (get('PRAGMA user_version').user_version === 0) db.exec('PRAGMA user_version=1');
  run(`DELETE FROM sessions WHERE token IN (
    SELECT token FROM (
      SELECT token, ROW_NUMBER() OVER (PARTITION BY account_id ORDER BY expires DESC,rowid DESC) AS position
      FROM sessions WHERE role='admin' AND expires>?
    ) WHERE position>?
  )`, Date.now(), maxMasjidAdminSessions);
 });
}

openTenant('main');
if (!registryGet('SELECT id FROM owner') && process.env.MAHALLU_OWNER_USERNAME && process.env.MAHALLU_OWNER_PASSWORD) {
  registryRun('INSERT OR IGNORE INTO owner VALUES (1,?,?)', process.env.MAHALLU_OWNER_USERNAME, hash(process.env.MAHALLU_OWNER_PASSWORD));
}
delete process.env.MAHALLU_OWNER_PASSWORD;

function validatePoster(value) {
  if (!value) return null;
  check(typeof value === 'string' && value.length <= 5_600_000, 'imageSize');
  const match = /^data:image\/(jpeg|png|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  check(match, 'imageType');
  const bytes = Buffer.from(match[2], 'base64');
  const signatures = {
    jpeg: bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
    png: bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    gif: /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString()),
    webp: bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP'
  };
  check(signatures[match[1]], 'imageType');
  return value;
}

function brandingImage(value, size) {
  check(typeof value === 'string' && value.length <= 2_700_000, 'brandingImageSize');
  const validated = validatePoster(value);
  if (size) {
    check(validated.startsWith('data:image/png;base64,'), 'invalid');
    const header = Buffer.from(validated.split(',')[1].slice(0, 40), 'base64');
    check(header.length >= 24 && header.readUInt32BE(16) === size && header.readUInt32BE(20) === size, 'invalid');
  }
  return validated;
}

function saveBranding(body) {
  const changes = {};
  if (Object.hasOwn(body, 'name')) {
    changes.name = clean(body.name, 60);
    check(changes.name);
  }
  for (const key of ['primary', 'background', 'accent']) {
    if (!Object.hasOwn(body, key)) continue;
    const color = body[key];
    check(typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color));
    changes[key] = color;
  }
  const logo = body.logo ? brandingImage(body.logo, 512) : null;
  const small = body.logoSmall ? brandingImage(body.logoSmall, 192) : null;
  const hero = body.hero ? brandingImage(body.hero) : null;
  check(Boolean(logo) === Boolean(small) && !(logo && body.removeLogo) && !(hero && body.removeHero));
  platformWrite(() => {
    const previous = registryGet('SELECT * FROM app_appearance WHERE id=1');
    const settings = { ...JSON.parse(previous.settings), ...changes };
    registryRun('UPDATE app_appearance SET settings=?,logo=?,logo_small=?,hero=?,revision=? WHERE id=1',
      json(settings), logo || (body.removeLogo ? null : previous.logo), small || (body.removeLogo ? null : previous.logo_small),
      hero || (body.removeHero ? null : previous.hero), randomBytes(8).toString('hex'));
  });
}

function saveCaptions(body) {
  check(body.captions && typeof body.captions === 'object' && !Array.isArray(body.captions));
  const entries = Object.entries(body.captions);
  check(entries.length <= 450);
  const captions = Object.create(null);
  for (const [key, values] of entries) {
    check(/^[a-z][a-zA-Z0-9]{0,63}$/.test(key) && Array.isArray(values) && values.length === 2 && values.every(value => typeof value === 'string' && value.length <= 1500));
    const translated = values.map(value => value.trim());
    captions[key] = translated;
  }
  platformWrite(() => {
    const settings = JSON.parse(registryGet('SELECT settings FROM app_appearance WHERE id=1').settings);
    const previous = body.partial === true ? settings.captions : {};
    const updated = Object.fromEntries(Object.entries({ ...previous, ...captions }).filter(([, values]) => values.some(Boolean)));
    registryRun('UPDATE app_appearance SET settings=?,revision=? WHERE id=1',
      json({ ...settings, captions: updated }), randomBytes(8).toString('hex'));
  });
}

function tokenSettings(body, event) {
  const limit = Number(body.limit);
  const limitMode = clean(body.limitMode);
  const deadline = clean(body.deadline);
  check(Number.isInteger(limit) && limit >= 1 && limit <= 500 && ['home', 'member'].includes(limitMode) && dateTime(deadline));
  check(deadline <= event.date + 'T' + event.time, 'deadlineInvalid');
  return { limit, limitMode, deadline, food: clean(body.food) };
}

function masjidList() {
  return registryAll('SELECT id,name FROM masjids WHERE deleted=0 ORDER BY name,id').map(org => inTenant(org.id, () => {
    const profile = masjid();
    return { ...org, name: profile.name || org.name, nameMl: profile.nameMl || '' };
  }));
}

function adminMasjid(username) {
  for (const org of registryAll('SELECT id FROM masjids WHERE deleted=0')) {
    const account = inTenant(org.id, () => get('SELECT * FROM admins WHERE username=?', username));
    if (account) return { scope: org.id, account };
  }
}

function familyMasjids(username, password) {
  if (!username || typeof password !== 'string' || password.length > 128) return [];
  const matchesIn = [];
  for (const org of registryAll('SELECT id FROM masjids WHERE deleted=0')) {
    const account = inTenant(org.id, () => get('SELECT id,username,password FROM homes WHERE username=?', username));
    if (account && matches(password, account.password)) {
      matchesIn.push({ scope: org.id, account });
      if (matchesIn.length > 1) break;
    }
  }
  return matchesIn;
}

function checkAdminUsername(username, except) {
  const duplicate = adminMasjid(username);
  check(!registryGet('SELECT id FROM owner WHERE username=?', username) && (!duplicate || duplicate.scope === except), 'adminUsernameUsed');
}

function platformWrite(action) {
  platform.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    platform.exec('COMMIT');
    return result;
  } catch (error) {
    platform.exec('ROLLBACK');
    throw error;
  }
}

function ownerState(owner) {
  return { account: { role: 'owner', username: owner.username, owner: true }, appearance: appearance(), library: libraryDocuments(), organizations: masjidList().map(org =>
    inTenant(org.id, () => ({ ...org, adminAccess: adminAccess(org.id), adminUsername: get('SELECT username FROM admins ORDER BY id LIMIT 1')?.username,
      homes: get('SELECT COUNT(*) AS count FROM homes').count, members: get('SELECT COUNT(*) AS count FROM members').count }))) };
}

function libraryDocuments() {
  return registryAll('SELECT id,title,title_ml AS titleMl,category,description FROM library_documents ORDER BY title COLLATE NOCASE,id');
}

let deliveringReminders = false;
async function deliverProgrammeReminders(now = Date.now(), send = webPush.sendNotification) {
  if (deliveringReminders) return;
  deliveringReminders = true;
  try {
    const today = programmeDay(now);
    const theme = appearance();
    const contact = registryGet('SELECT username FROM owner')?.username;
    const subject = process.env.MAHALLU_PUSH_SUBJECT || (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact || '') ? 'mailto:' + contact : 'mailto:notifications@example.com');
    const jobs = [];
    const tenants = registryAll('SELECT DISTINCT tenant FROM push_subscriptions ORDER BY tenant');
    for (const { tenant } of tenants) {
      if (!activeMasjid(tenant)) continue;
      const events = inTenant(tenant, () => all(`SELECT id,details FROM events_posts
        WHERE json_extract(details,'$.kind')='event' AND json_extract(details,'$.published')=1 AND json_extract(details,'$.date')=?`, today).map(packed));
      for (const event of events) {
        if (now < reminderStart(event) || programmeEnded(event, now)) continue;
        const key = event.id + ':' + event.date;
        const subscriptions = registryAll(`SELECT s.id,s.subscription,s.language FROM push_subscriptions s
          LEFT JOIN push_deliveries d ON d.subscription_id=s.id AND d.programme_key=?
          WHERE s.tenant=? AND (d.subscription_id IS NULL OR (d.sent=0 AND d.lease_until<=?)) LIMIT ?`,
          key, tenant, now, 100 - jobs.length);
        for (const sub of subscriptions) {
          const claim = registryRun(`INSERT INTO push_deliveries(subscription_id,programme_key,lease_until)
            SELECT id,?,? FROM push_subscriptions WHERE id=?
            ON CONFLICT(subscription_id,programme_key) DO UPDATE SET lease_until=excluded.lease_until
            WHERE push_deliveries.sent=0 AND push_deliveries.lease_until<=?`, key, now + 300_000, sub.id, now);
          if (claim.changes) jobs.push({ sub, event, key, tenant });
        }
        if (jobs.length >= 100) break;
      }
      if (jobs.length >= 100) break;
    }
    for (let start = 0; start < jobs.length; start += 8) {
      await Promise.all(jobs.slice(start, start + 8).map(async ({ sub, event, key, tenant }) => {
        if (!registryGet('SELECT id FROM push_subscriptions WHERE id=?', sub.id) || programmeEnded(event, Date.now())) return;
        const index = sub.language === 'ml' ? 1 : 0;
        const heading = theme.captions.programmeReminder?.[index] || (index ? 'ഇന്നത്തെ പരിപാടി' : 'Programme today');
        const payload = json({
          title: theme.name + ' · ' + heading.replaceAll('{appName}', theme.name),
          body: [event.title, event.time + ' IST', event.venue].filter(Boolean).join(' · '),
          url: '/?programme=' + event.id + '&masjid=' + tenant,
          tag: 'programme-' + tenant + '-' + key
        });
        try {
          await send(JSON.parse(sub.subscription), payload, {
            TTL: Math.max(0, Math.min(43_200, Math.floor((programmeEnd(event) - Date.now()) / 1000))),
            timeout: 10_000, vapidDetails: { subject, ...vapid }
          });
          registryRun('UPDATE push_deliveries SET sent=1 WHERE subscription_id=? AND programme_key=?', sub.id, key);
        } catch (error) {
          if (error.statusCode === 404 || error.statusCode === 410) registryRun('DELETE FROM push_subscriptions WHERE id=?', sub.id);
        }
      }));
    }
  } finally {
    deliveringReminders = false;
  }
}

function scheduleReminders() {
  deliverProgrammeReminders().catch(error => console.error('Programme reminder processing failed:', error.message));
}

function libraryPdf(encoded) {
  check(typeof encoded === 'string' && encoded.length <= 4 * Math.ceil(maxLibraryPdfBytes / 3), 'librarySize');
  const bytes = Buffer.from(encoded, 'base64');
  check(bytes.length <= maxLibraryPdfBytes, 'librarySize');
  check(/^%PDF-[12]\.\d/.test(bytes.subarray(0, 12).toString('ascii')) &&
    /%%EOF[\x00\x09\x0a\x0c\x0d\x20]*$/.test(bytes.subarray(-2048).toString('ascii')), 'libraryInvalidPdf');
  return bytes;
}

function saveLibraryDocument(body, id) {
  const title = required(body.title);
  const titleMl = clean(body.titleMl);
  const category = body.category;
  const description = clean(body.description, 1000);
  check(libraryCategories.includes(category));
  const pdf = body.pdf ? libraryPdf(body.pdf) : null;
  if (id) {
    const result = pdf ? registryRun('UPDATE library_documents SET title=?,title_ml=?,category=?,description=?,pdf=? WHERE id=?', title, titleMl, category, description, pdf, id) :
      registryRun('UPDATE library_documents SET title=?,title_ml=?,category=?,description=? WHERE id=?', title, titleMl, category, description, id);
    if (!result.changes) fail('missing', 404);
  } else {
    check(pdf, 'libraryInvalidPdf');
    registryRun('INSERT INTO library_documents(title,title_ml,category,description,pdf) VALUES (?,?,?,?,?)', title, titleMl, category, description, pdf);
  }
}

async function api(req, res, url) {
  const [, , resource, rawId, action, itemId] = url.pathname.split('/');
  const { scope, token } = sessionCookie(req);
  const method = req.method;
  if (resource === 'appearance' && method === 'GET') return appearance();
  if (resource === 'masjids' && method === 'GET') return masjidList();
  if (resource === 'masjid' && method === 'GET') {
    const id = url.searchParams.get('masjid') || (scope !== 'owner' ? scope : 'main');
    const org = activeMasjid(id) || activeMasjid('main');
    return org ? inTenant(org.id, masjid) : {};
  }
  if (resource === 'login' && method === 'POST') {
    const body = await bodyOf(req);
    const now = Date.now();
    for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
    const ip = req.socket.remoteAddress;
    const limit = attempts.get(ip) || { count: 0, until: now + 15 * 60_000 };
    if (limit.count >= 15) fail('rateLimit', 429);
    const role = body.role === 'admin' ? 'admin' : 'home';
    const username = clean(body.username, 64);
    const owner = role === 'admin' && registryGet('SELECT * FROM owner WHERE username=?', username);
    const family = role === 'home' ? familyMasjids(username, body.password) : [];
    const found = owner ? { scope: 'owner', account: owner } : role === 'admin' ? adminMasjid(username) : family[0];
    const account = found?.account;
    if (!account || family.length > 1 || (role === 'admin' && !matches(body.password, account.password))) {
      limit.count++;
      attempts.set(ip, limit);
      fail(family.length > 1 ? 'familyLoginAmbiguous' : 'badLogin', 401);
    }
    attempts.delete(ip);
    if (role === 'admin' && !owner && !adminAccess(found.scope)) fail('adminAccessDisabled', 403);
    const next = randomBytes(32).toString('hex');
    if (owner) {
      registryRun('DELETE FROM owner_sessions WHERE expires<?', now);
      registryRun('INSERT INTO owner_sessions VALUES (?,NULL,?)', next, now + sessionAge * 1000);
    } else {
      inTenant(found.scope, () => transaction(() => {
        const oldToken = scope === found.scope ? token : '';
        if (role === 'admin') {
          const existing = get("SELECT COUNT(*) AS count FROM sessions WHERE role='admin' AND account_id=? AND expires>? AND token<>?",
            account.id, now, oldToken).count;
          if (existing >= maxMasjidAdminSessions) fail('adminSessionLimit', 409);
        }
        run('DELETE FROM sessions WHERE expires<=? OR token=?', now, oldToken);
        run('INSERT INTO sessions VALUES (?,?,?,?)', next, role, account.id, now + sessionAge * 1000);
      }));
    }
    if (scope === 'owner') registryRun('DELETE FROM owner_sessions WHERE token=?', token);
    else if (scope !== found.scope && activeMasjid(scope)) inTenant(scope, () => run('DELETE FROM sessions WHERE token=?', token));
    res.setHeader('Set-Cookie', cookie(found.scope + '.' + next, sessionAge));
    return owner ? ownerState(owner) : inTenant(found.scope, () => state({ role, account_id: account.id, username: account.username }));
  }

  if (scope === 'owner') {
    const ownerSession = registryGet('SELECT * FROM owner_sessions WHERE token=? AND expires>?', token, Date.now());
    if (!ownerSession) fail('signInFirst', 401);
    const owner = registryGet('SELECT * FROM owner');
    if (resource === 'library' && action === 'pdf' && ['GET', 'HEAD'].includes(method)) {
      return serveLibraryPdf(req, res, Number(rawId), url.searchParams.has('download'));
    }
    if (resource === 'logout' && method === 'POST') {
      await bodyOf(req);
      registryRun('DELETE FROM owner_sessions WHERE token=?', token);
      res.setHeader('Set-Cookie', cookie('', 0));
      return {};
    }
    if (resource === 'owner') {
      if (rawId === 'library' && ['POST', 'PUT', 'DELETE'].includes(method)) {
        const id = Number(action);
        check(!itemId && (method === 'POST' ? !action : Number.isSafeInteger(id) && id > 0));
        const body = await bodyOf(req, 4 * Math.ceil(maxLibraryPdfBytes / 3) + 16_384, 'librarySize');
        if (!registryGet('SELECT token FROM owner_sessions WHERE token=? AND expires>?', token, Date.now())) fail('signInFirst', 401);
        if (method === 'DELETE') {
          if (!registryRun('DELETE FROM library_documents WHERE id=?', id).changes) fail('missing', 404);
        } else saveLibraryDocument(body, method === 'POST' ? null : id);
        return ownerState(owner);
      }
      const body = await bodyOf(req);
      if (method === 'PUT' && ['appearance', 'captions'].includes(rawId)) {
        if (rawId === 'appearance') saveBranding(body);
        else saveCaptions(body);
        return ownerState(owner);
      }
      if (rawId === 'exit' && method === 'POST') {
        registryRun('UPDATE owner_sessions SET masjid=NULL WHERE token=?', token);
        return ownerState(owner);
      }
      if (rawId === 'open' && method === 'POST') {
        const org = activeMasjid(clean(body.masjid, 24));
        if (!org) fail('missing', 404);
        registryRun('UPDATE owner_sessions SET masjid=? WHERE token=?', org.id, token);
        return inTenant(org.id, () => state({ role: 'admin', account_id: owner.id, username: owner.username, owner: true }));
      }
      if (rawId === 'masjids' && ['POST', 'PUT'].includes(method)) {
        const username = clean(body.username, 64);
        const password = body.password;
        check(username.length >= 2);
        check(typeof password === 'string' && password.length >= 4 && password.length <= 128, 'passwordLength');
        platformWrite(() => {
          if (method === 'POST') {
            const name = required(body.name);
            const id = randomBytes(12).toString('hex');
            checkAdminUsername(username);
            openTenant(id, { name, username, password });
            registryRun('INSERT INTO masjids(id,name,admin_access) VALUES (?,?,0)', id, name);
          } else {
            const org = activeMasjid(clean(body.masjid, 24));
            if (!org) fail('missing', 404);
            checkAdminUsername(username, org.id);
            inTenant(org.id, () => transaction(() => {
              run('UPDATE admins SET username=?,password=?', username, hash(password));
              run("DELETE FROM sessions WHERE role='admin'");
            }));
          }
        });
        return ownerState(owner);
      }
      if (rawId === 'masjid-profile' && method === 'PUT') {
        const name = required(body.name);
        const nameMl = clean(body.nameMl);
        platformWrite(() => {
          const org = activeMasjid(clean(body.masjid, 24));
          if (!org) fail('missing', 404);
          inTenant(org.id, () => {
            run('INSERT INTO masjid_profile(id,details) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET details=excluded.details',
              json({ ...masjid(), name, nameMl }));
          });
          registryRun('UPDATE masjids SET name=? WHERE id=?', name, org.id);
        });
        return ownerState(owner);
      }
      if (rawId === 'masjids' && method === 'DELETE') {
        platformWrite(() => {
          const org = activeMasjid(clean(body.masjid, 24));
          if (!org) fail('missing', 404);
          registryRun('UPDATE masjids SET deleted=1,admin_access=0 WHERE id=?', org.id);
          registryRun('UPDATE owner_sessions SET masjid=NULL WHERE masjid=?', org.id);
          registryRun('DELETE FROM push_subscriptions WHERE tenant=?', org.id);
          inTenant(org.id, () => run('DELETE FROM sessions'));
        });
        return ownerState(owner);
      }
      if (rawId === 'access' && method === 'PUT') {
        const org = activeMasjid(clean(body.masjid, 24));
        if (!org) fail('missing', 404);
        check(typeof body.granted === 'boolean');
        platformWrite(() => {
          registryRun('UPDATE masjids SET admin_access=? WHERE id=?', Number(body.granted), org.id);
          if (!body.granted) inTenant(org.id, () => run("DELETE FROM sessions WHERE role='admin'"));
        });
        return ownerState(owner);
      }
      if (rawId === 'account' && method === 'PUT') {
        const updated = platformWrite(() => {
          if (!registryGet('SELECT token FROM owner_sessions WHERE token=? AND expires>?', token, Date.now())) fail('signInFirst', 401);
          const current = registryGet('SELECT username,password FROM owner WHERE id=1');
          check(matches(body.currentPassword, current.password), 'wrongPassword');
          const username = body.username === undefined ? current.username : clean(body.username, 64);
          check(username.length >= 2);
          check(!adminMasjid(username), 'adminUsernameUsed');
          const password = body.password ?? '';
          check(typeof password === 'string' && (!password || (password.length >= 8 && password.length <= 128)), 'ownerPasswordLength');
          if (username !== current.username || password) {
            registryRun('UPDATE owner SET username=?,password=? WHERE id=1', username, password ? hash(password) : current.password);
            registryRun('DELETE FROM owner_sessions WHERE token<>?', token);
          }
          return { username };
        });
        return ownerState(updated);
      }
      fail('missing', 404);
    }
    if (resource === 'state' && !ownerSession.masjid && method === 'GET') return ownerState(owner);
    if (!ownerSession.masjid) fail('forbidden', 403);
    const requested = req.headers['x-mahallu-tenant'] || url.searchParams.get('masjid');
    if (resource !== 'state' && requested !== ownerSession.masjid) fail('masjidChanged', 409);
    return inTenant(ownerSession.masjid, () => tenantApi(req, res, url, token, owner));
  }
  if (resource === 'owner') fail('forbidden', 403);
  if (!activeMasjid(scope)) fail('signInFirst', 401);
  const requested = req.headers['x-mahallu-tenant'] || url.searchParams.get('masjid');
  if (resource !== 'state' && requested && requested !== scope) fail('masjidChanged', 409);
  return inTenant(scope, () => tenantApi(req, res, url, token));
}

async function tenantApi(req, res, url, token, owner) {
  const method = req.method;
  const [, , resource, rawId, action] = url.pathname.split('/');
  const id = Number(rawId);
  const session = owner ? { owner: true, role: 'admin', account_id: owner.id } :
    get('SELECT * FROM sessions WHERE token=? AND expires>?', token, Date.now());
  const account = owner || (session && get(`SELECT * FROM ${accountTable(session.role)} WHERE id=?`, session.account_id));
  if (!account) fail('signInFirst', 401);
  if (!owner && session.role === 'admin' && !adminAccess(tenantId())) fail('signInFirst', 401);
  session.username = account.username;
  const admin = session.role === 'admin';
  const adminOnly = () => { if (!admin) fail('forbidden', 403); };
  const ownHome = homeId => {
    if (!admin && homeId !== account.id) fail('forbidden', 403);
    const home = get('SELECT * FROM homes WHERE id=?', homeId);
    if (!home) fail('missing', 404);
    return home;
  };
  if (resource === 'state' && method === 'GET') return state(session);
  if (resource === 'messages' && method === 'GET') {
    const thread = get('SELECT * FROM message_threads WHERE id=?', id);
    if (!thread || (!admin && thread.home_id !== account.id)) fail('missing', 404);
    return { thread, replies: all('SELECT * FROM message_replies WHERE thread_id=? ORDER BY id', id) };
  }
  if (resource === 'library' && action === 'pdf' && ['GET', 'HEAD'].includes(method)) {
    if (admin) fail('forbidden', 403);
    return serveLibraryPdf(req, res, id, url.searchParams.has('download'));
  }
  if (resource === 'tokens' && action === 'qr' && method === 'GET') {
    const pass = get('SELECT home_id,qr_key FROM food_tokens WHERE id=?', id);
    if (!pass || (!admin && pass.home_id !== account.id)) fail('missing', 404);
    const png = await QRCode.toBuffer('mahallu-food:v1:' + pass.qr_key, { width: 400, margin: 4, errorCorrectionLevel: 'M' });
    res.setHeader('Content-Type', 'image/png');
    if (url.searchParams.has('download')) res.setHeader('Content-Disposition', `attachment; filename="food-pass-${id}.png"`);
    res.end(png);
    return;
  }
  if (resource === 'homes' && rawId === 'template' && method === 'GET') {
    adminOnly();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="household-import-template.csv"');
    res.end('\uFEFF' + householdImportFields().map(field => csvHeader(field.header)).join(',') + '\r\n');
    return;
  }
  if (resource === 'events' && action === 'poster' && method === 'GET') {
    const row = get('SELECT * FROM events_posts WHERE id=?', id);
    if (!row?.poster || (!admin && !packed(row).published)) fail('missing', 404);
    const [, mime, encoded] = /^data:(image\/\w+);base64,(.*)$/.exec(row.poster);
    res.setHeader('Content-Type', mime);
    if (url.searchParams.has('download')) res.setHeader('Content-Disposition', `attachment; filename="event-${id}.${mime.split('/')[1]}"`);
    res.end(Buffer.from(encoded, 'base64'));
    return;
  }
  if (!['POST', 'PUT', 'DELETE'].includes(method)) fail('missing', 404);
  const body = await bodyOf(req);
  if (!activeMasjid(tenantId())) fail('signInFirst', 401);
  if (!owner && admin && !adminAccess(tenantId())) fail('signInFirst', 401);
  if (resource === 'tokens' && rawId === 'scan' && method === 'POST') {
    adminOnly();
    const match = typeof body.code === 'string' && /^mahallu-food:v1:([a-f0-9]{48})$/.exec(body.code);
    check(match, 'scanInvalid');
    const eventId = Number(body.event_id);
    check(Number.isSafeInteger(eventId) && eventId > 0, 'scanChooseEvent');
    const scanned = transaction(() => {
      const pass = get(`SELECT food_tokens.id,event_id,count,status,homes.number,homes.details
        FROM food_tokens JOIN homes ON homes.id=home_id WHERE qr_key=?`, match[1]);
      if (!pass) fail('scanInvalid', 404);
      check(pass.event_id === eventId, 'scanWrongEvent');
      check(!programmeEnded(JSON.parse(get('SELECT details FROM events_posts WHERE id=?', eventId).details)), 'programmeEnded');
      const alreadyRedeemed = pass.status === 'redeemed';
      if (!alreadyRedeemed) run("UPDATE food_tokens SET status='redeemed' WHERE id=?", pass.id);
      return { number: pass.number, name: JSON.parse(pass.details).name, count: pass.count, alreadyRedeemed };
    });
    return { ...state(session), scanned };
  }
  if (resource === 'homes' && rawId === 'import' && method === 'POST') {
    adminOnly();
    const imported = await importHouseholds(body);
    return { ...state(session), imported };
  }
  if (resource === 'push-subscription' && ['PUT', 'DELETE'].includes(method)) {
    if (admin) fail('forbidden', 403);
    const endpoint = pushEndpoint(body.endpoint);
    check(endpoint, 'reminderUnsupported');
    if (method === 'DELETE') {
      registryRun('DELETE FROM push_subscriptions WHERE endpoint=? AND tenant=? AND home_id=?', endpoint, tenantId(), account.id);
    } else {
      const subscription = pushSubscription(body);
      check(subscription, 'reminderUnsupported');
      platformWrite(() => {
        registryRun('DELETE FROM push_subscriptions WHERE endpoint=? AND (tenant<>? OR home_id<>?)', endpoint, tenantId(), account.id);
        registryRun(`INSERT INTO push_subscriptions(endpoint,tenant,home_id,subscription,language) VALUES (?,?,?,?,?)
          ON CONFLICT(endpoint) DO UPDATE SET subscription=excluded.subscription,language=excluded.language`,
        endpoint, tenantId(), account.id, json(subscription), body.language === 'ml' ? 'ml' : 'en');
      });
    }
    return {};
  }
  if (resource === 'logout' && method === 'POST') {
    const endpoint = !admin && pushEndpoint(body.endpoint);
    if (endpoint) registryRun('DELETE FROM push_subscriptions WHERE endpoint=? AND tenant=? AND home_id=?', endpoint, tenantId(), account.id);
    run('DELETE FROM sessions WHERE token=?', token);
    res.setHeader('Set-Cookie', cookie('', 0));
    return {};
  }
  if (resource === 'masjid' && method === 'PUT') {
    adminOnly();
    const profile = pick(body, 'name nameMl registration address contact phone email');
    check(!profile.email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email), 'invalid');
    run('INSERT INTO masjid_profile(id,details) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET details=excluded.details', json(profile));
  } else if (resource === 'account' && method === 'PUT') {
    if (owner) fail('forbidden', 403);
    if (!matches(body.currentPassword, account.password)) fail('wrongPassword');
    const username = admin ? clean(body.username, 64) : account.username;
    if (admin) check(username.length >= 2);
    else if (Object.hasOwn(body, 'username') && body.username !== username) fail('familyUsernameLocked', 403);
    if (!admin || body.password) check(typeof body.password === 'string' && body.password.length >= 4 && body.password.length <= 128, 'passwordLength');
    const update = () => transaction(() => {
      run(`UPDATE ${accountTable(session.role)} SET username=?,password=? WHERE id=?`, username, body.password ? hash(body.password) : account.password, account.id);
      if (body.password) run('DELETE FROM sessions WHERE role=? AND account_id=? AND token<>?', session.role, account.id, token);
    });
    if (admin) platformWrite(() => { checkAdminUsername(username, tenantId()); update(); });
    else update();
    session.username = username;
  } else if (resource === 'homes') {
    if (method === 'DELETE') {
      adminOnly();
      registryRun('DELETE FROM push_subscriptions WHERE tenant=? AND home_id=?', tenantId(), id);
      transaction(() => {
        run("DELETE FROM sessions WHERE role='home' AND account_id=?", id);
        run('DELETE FROM homes WHERE id=?', id);
      });
    } else {
      const existing = method === 'PUT' ? ownHome(id) : (adminOnly(), null);
      const previous = existing && packed(existing);
      const details = recordDetails(body, 'home', previous);
      required(details.name);
      if (!admin) {
        details.finance = previous.finance;
        details.zakat = previous.zakat;
      }
      details.extra = extras(body, 'home', previous?.extra);
      const number = admin ? required(clean(body.number, 64)) : existing.number;
      if (!existing || (admin && body.password)) check(typeof body.password === 'string' && body.password.length >= 4 && body.password.length <= 128, 'passwordLength');
      if (existing) {
        transaction(() => {
          const username = existing.username === existing.number ? number : existing.username;
          run('UPDATE homes SET number=?,username=?,password=?,details=? WHERE id=?', number, username, admin && body.password ? hash(body.password) : existing.password, json(details), id);
          if (admin && body.password) run("DELETE FROM sessions WHERE role='home' AND account_id=?", id);
        });
      } else {
        run('INSERT INTO homes(number,username,password,details) VALUES (?,?,?,?)', number, number, hash(body.password), json(details));
      }
    }
  } else if (resource === 'members') {
    const existing = method !== 'POST' && get('SELECT * FROM members WHERE id=?', id);
    if (method !== 'POST' && !existing) fail('missing', 404);
    const homeId = existing ? existing.home_id : admin ? Number(body.home_id) : account.id;
    ownHome(homeId);
    if (method === 'DELETE') run('DELETE FROM members WHERE id=?', id);
    else {
      const destination = admin && body.home_id ? Number(body.home_id) : homeId;
      ownHome(destination);
      const previous = existing && packed(existing);
      const details = recordDetails(body, 'member', previous);
      required(details.name);
      check(details.age === '' || (/^\d{1,3}$/.test(details.age) && Number(details.age) <= 125));
      check(!details.study || studyLevels.includes(details.study));
      details.extra = extras(body, 'member', previous?.extra);
      if (existing) run('UPDATE members SET home_id=?,details=? WHERE id=?', destination, json(details), id);
      else run('INSERT INTO members(home_id,details) VALUES (?,?)', destination, json(details));
    }
  } else if (resource === 'fields') {
    adminOnly();
    if (rawId === 'built-in' && method === 'PUT') {
      const { target, field, hidden, erase = false } = body;
      check(typeof target === 'string' && Object.hasOwn(builtInFields, target) &&
        builtInFields[target].includes(field) && typeof hidden === 'boolean' && typeof erase === 'boolean' && (!erase || hidden));
      transaction(() => {
        if (hidden) run('INSERT OR IGNORE INTO hidden_fields(target,field) VALUES (?,?)', target, field);
        else run('DELETE FROM hidden_fields WHERE target=? AND field=?', target, field);
        if (erase) {
          const table = target === 'home' ? 'homes' : 'members';
          run(`UPDATE ${table} SET details=json_remove(details,?)`, '$.' + field);
        }
      });
    } else if (method === 'DELETE') {
      const field = get('SELECT target FROM custom_fields WHERE id=?', id);
      if (!field) fail('missing', 404);
      transaction(() => {
        const table = field.target === 'home' ? 'homes' : 'members';
        run(`UPDATE ${table} SET details=json_remove(details,?)`, '$.extra."' + id + '"');
        run('DELETE FROM custom_fields WHERE id=?', id);
      });
    } else {
      const target = body.target;
      const type = body.type;
      check(['home', 'member'].includes(target) && ['text', 'checkbox', 'select'].includes(type));
      const options = type === 'select' && Array.isArray(body.options) ? [...new Set(body.options.map(option => clean(option)).filter(Boolean))].slice(0, 40) : [];
      check(type !== 'select' || options.length > 0);
      const details = json({ label: required(body.label), labelMl: clean(body.labelMl), type, options });
      if (method === 'POST') run('INSERT INTO custom_fields(target,details) VALUES (?,?)', target, details);
      else {
        const previous = get('SELECT * FROM custom_fields WHERE id=?', id);
        if (!previous) fail('missing', 404);
        check(previous.target === target && packed(previous).type === type);
        run('UPDATE custom_fields SET details=? WHERE id=?', details, id);
      }
    }
  } else if (resource === 'donations' && method === 'POST') {
    const amount = clean(body.amount, 20);
    check(/^\d{1,7}(?:\.\d{1,2})?$/.test(amount), 'donationAmountInvalid');
    const [rupees, fraction = ''] = amount.split('.');
    const paise = Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
    check(paise > 0, 'donationAmountInvalid');
    const home = admin ? (body.home_id ? ownHome(Number(body.home_id)) : null) : ownHome(account.id);
    const donor = home ? home.number + ' · ' + packed(home).name : required(body.donor);
    const eventId = body.event_id ? Number(body.event_id) : null;
    let programme = '';
    if (eventId !== null) {
      const row = get('SELECT * FROM events_posts WHERE id=?', eventId);
      const event = row && packed(row);
      check(event?.kind === 'event' && event.donations && (admin || event.published), 'donationProgrammeInvalid');
      programme = event.title;
    }
    run('INSERT INTO donations(home_id,event_id,donor,programme,paise,reference,submitted,status) VALUES (?,?,?,?,?,?,?,?)',
      home?.id ?? null, eventId, donor, programme, paise, clean(body.reference, 250), new Date().toISOString(), admin ? 'confirmed' : 'pending');
  } else if (resource === 'donations' && method === 'PUT') {
    adminOnly();
    check(['pending', 'confirmed', 'rejected'].includes(body.status));
    if (!run('UPDATE donations SET status=? WHERE id=?', body.status, id).changes) fail('missing', 404);
  } else if (resource === 'messages' && method === 'POST') {
    const message = clean(body.message, 3000);
    check(message);
    const sent = new Date().toISOString();
    transaction(() => {
      let threadId = id;
      if (!rawId) {
        if (admin) fail('forbidden', 403);
        threadId = run('INSERT INTO message_threads(home_id,subject,updated) VALUES (?,?,?)', account.id, required(body.subject), sent).lastInsertRowid;
      } else {
        const thread = get('SELECT * FROM message_threads WHERE id=?', id);
        if (!thread || (!admin && thread.home_id !== account.id)) fail('missing', 404);
        run('UPDATE message_threads SET updated=? WHERE id=?', sent, id);
      }
      run('INSERT INTO message_replies(thread_id,author,message,sent) VALUES (?,?,?,?)', threadId, admin ? 'admin' : 'home', message, sent);
    });
  } else if (resource === 'events') {
    adminOnly();
    if (action === 'release' && method === 'PUT') {
      transaction(() => {
        const row = get('SELECT id,details FROM events_posts WHERE id=?', id);
        if (!row) fail('missing', 404);
        const event = JSON.parse(row.details);
        check(event.kind === 'event');
        check(event.published || body.publish === true, 'publishFirst');
        const settings = tokenSettings(body, event);
        check(Date.parse(settings.deadline + '+05:30') > Date.now(), 'futureDeadline');
        run('UPDATE events_posts SET details=? WHERE id=?', json({ ...event, ...settings, published: true, tokens: true }), id);
      });
    } else if (action) fail('missing', 404);
    else if (method === 'DELETE') {
      run('DELETE FROM events_posts WHERE id=?', id);
      registryRun(`DELETE FROM push_deliveries WHERE programme_key LIKE ? AND subscription_id IN
        (SELECT id FROM push_subscriptions WHERE tenant=?)`, id + ':%', tenantId());
    }
    else {
      const details = pick(body, 'title date time endsAt venue description kind deadline food limitMode');
      required(details.title);
      check(['event', 'notice'].includes(details.kind));
      if (details.kind === 'event') {
        const startsAt = details.date + 'T' + details.time;
        check(dateTime(startsAt));
        check(!details.endsAt || (dateTime(details.endsAt) && details.endsAt > startsAt), 'programmeEndInvalid');
      }
      details.published = body.published === true;
      details.donations = details.kind === 'event' && body.donations === true;
      details.tokens = details.kind === 'event' && body.tokens === true;
      details.limit = Number(body.limit);
      if (details.tokens) {
        Object.assign(details, tokenSettings(body, details));
        if (method === 'POST' && details.published) check(Date.parse(details.deadline + '+05:30') > Date.now(), 'futureDeadline');
      }
      const existing = method === 'PUT' && get('SELECT poster FROM events_posts WHERE id=?', id);
      if (method === 'PUT' && !existing) fail('missing', 404);
      const poster = body.poster ? validatePoster(body.poster) : body.removePoster ? null : existing?.poster || null;
      if (existing) run('UPDATE events_posts SET details=?,poster=? WHERE id=?', json(details), poster, id);
      else run('INSERT INTO events_posts(details,poster) VALUES (?,?)', json(details), poster);
    }
  } else if (resource === 'tokens' && method === 'POST') {
    if (admin) fail('forbidden', 403);
    transaction(() => {
      const row = get('SELECT * FROM events_posts WHERE id=?', Number(body.event_id));
      const event = row && packed(row);
      check(event?.published && event.tokens && Date.parse(event.deadline + '+05:30') > Date.now(), 'closed');
      check(!get('SELECT id FROM food_tokens WHERE event_id=? AND home_id=?', event.id, account.id), 'alreadyApplied');
      const members = get('SELECT COUNT(*) AS count FROM members WHERE home_id=?', account.id).count;
      const count = event.limit * (event.limitMode === 'member' ? members : 1);
      check(count >= 1, 'registerMember');
      run("INSERT INTO food_tokens(event_id,home_id,count,submitted,status,qr_key) VALUES (?,?,?,?,'verified',?)",
        event.id, account.id, count, new Date().toISOString(), randomBytes(24).toString('hex'));
    });
  } else if (resource === 'tokens' && method === 'PUT') {
    adminOnly();
    check(['pending', 'verified', 'redeemed'].includes(body.status));
    transaction(() => {
      const event = get('SELECT details FROM events_posts JOIN food_tokens ON events_posts.id=event_id WHERE food_tokens.id=?', id);
      if (!event) fail('missing', 404);
      check(!programmeEnded(JSON.parse(event.details)), 'programmeEnded');
      run('UPDATE food_tokens SET status=? WHERE id=?', body.status, id);
    });
  } else fail('missing', 404);
  return state(session);
}

const staticFiles = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/scanner.js': ['scanner.js', 'text/javascript'],
  '/qr-decoder.js': [require.resolve('jsqr'), 'text/javascript'],
  '/locale.js': ['locale.js', 'text/javascript'],
  '/styles.css': ['styles.css', 'text/css'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/sw.js': ['sw.js', 'text/javascript'],
  '/demo-poster.jpg': ['demo-poster.jpg', 'image/jpeg'],
  '/demo-en.vtt': ['demo-en.vtt', 'text/vtt'],
  '/demo-ml.vtt': ['demo-ml.vtt', 'text/vtt'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png']
};

function writeMediaHeaders(req, res, size, type, extra = {}) {
  let start = 0;
  let end = size - 1;
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(Number(match[2]), end);
    } else if (match?.[2]) start = Math.max(0, size - Number(match[2]));
    else start = size;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      res.end();
      return;
    }
  }
  res.writeHead(range ? 206 : 200, {
    'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, ...extra,
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {})
  });
  if (req.method === 'HEAD') { res.end(); return; }
  return { start, end };
}

function serveLibraryPdf(req, res, id, download) {
  if (!Number.isSafeInteger(id) || id < 1) fail('missing', 404);
  const file = registryGet('SELECT length(pdf) AS size FROM library_documents WHERE id=?', id);
  if (!file) fail('missing', 404);
  const range = writeMediaHeaders(req, res, file.size, 'application/pdf', {
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="mahallu-library-${id}.pdf"`,
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'"
  });
  if (range) {
    const { start, end } = range;
    const row = registryGet('SELECT substr(pdf,?,?) AS chunk FROM library_documents WHERE id=?', start + 1, end - start + 1, id);
    res.end(row.chunk);
  }
}

async function serveDemo(req, res) {
  const file = path.join(__dirname, 'public', 'demo.mp4');
  const { size } = statSync(file);
  const range = writeMediaHeaders(req, res, size, 'video/mp4');
  if (range) await pipeline(createReadStream(file, range), res).catch(error => {
    if (!res.destroyed) throw error;
  });
}

http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
      const payload = await api(req, res, url);
      if (!res.writableEnded) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(json(payload));
      }
    } else if (['GET', 'HEAD'].includes(req.method) && url.pathname === '/demo.mp4') {
      await serveDemo(req, res);
    } else if (req.method === 'GET' && url.pathname === '/appearance.css') {
      const theme = appearance();
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(`:root{--primary:${theme.primary};--primary-text:${contrastingText(theme.primary)};--app-background:${theme.background};--gold:${theme.accent}}`);
    } else if (req.method === 'GET' && ['/app-logo-512.png', '/app-logo-192.png', '/app-hero'].includes(url.pathname)) {
      const { logo, logo_small: small, hero } = registryGet('SELECT logo,logo_small,hero FROM app_appearance WHERE id=1');
      const value = url.pathname === '/app-hero' ? hero : url.pathname === '/app-logo-192.png' ? small : logo;
      if (!value) fail('missing', 404);
      const [, mime, encoded] = /^data:(image\/\w+);base64,(.*)$/.exec(value);
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
      res.end(Buffer.from(encoded, 'base64'));
    } else {
      const file = staticFiles[url.pathname];
      if (!file || req.method !== 'GET') fail('missing', 404);
      res.setHeader('Content-Type', file[1].startsWith('image/') ? file[1] : file[1] + '; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      const asset = readFileSync(path.resolve(__dirname, 'public', file[0]));
      if (url.pathname !== '/manifest.webmanifest') res.end(asset);
      else {
        const theme = appearance();
        const manifest = JSON.parse(asset);
        manifest.name = manifest.short_name = theme.name;
        manifest.theme_color = theme.primary;
        manifest.background_color = theme.background;
        if (theme.hasLogo) manifest.icons = [192, 512].map(size => ({ src: `/app-logo-${size}.png?v=${theme.revision}`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any' }));
        res.end(json(manifest));
      }
    }
  } catch (error) {
    const duplicate = /UNIQUE constraint failed/.test(error.message);
    if (!error.status && !duplicate) console.error(error);
    if (!res.writableEnded) {
      res.writeHead(error.status || (duplicate ? 409 : 500), { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(json({ error: error.status ? error.message : duplicate ? 'duplicate' : 'serverError', row: error.row }));
    }
  }
}).listen(Number(process.env.PORT || 3000), process.env.HOST || '127.0.0.1', () => {
  console.log(`Mahallu Management is listening on http://${process.env.HOST || '127.0.0.1'}:${process.env.PORT || 3000}`);
  if (process.env.MAHALLU_DISABLE_PUSH_WORKER !== '1') {
    scheduleReminders();
    setInterval(scheduleReminders, 60_000).unref();
  }
});

module.exports = { deliverProgrammeReminders };
