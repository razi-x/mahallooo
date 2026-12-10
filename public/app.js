const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const toast = document.querySelector('#toast');
const icons = { dashboard: '⊞', directory: '▤', family: '♧', events: '▦', tokens: '◇', fields: '⊕', settings: '⚙', library: '▤', logout: '↪', homes: '⌂', members: '♧', upcoming: '▦', requests: '◇', addHome: '+', newPost: '+', menu: '☰' };
const libraryCategories = ['dhikr', 'kitab', 'quran', 'other'];
let language = localStorage.getItem('mahallu-language') === 'ml' ? 'ml' : 'en';
let data;
let ownerPage = 'dashboard';
let appearanceSection = 'appIdentity';
let openCaptionGroup = 'signInScreen';
let libraryFilter = '';
let appearance = { name: 'Mahallu', primary: '#4e4197', background: '#f3f3f6', accent: '#eac887', captions: {} };
let appliedAppearance;
let page = 'dashboard';
let role = 'admin';
let selectedHomeId;
let filters = {};
let menuOpen = false;
let dialogContext;
let qrScanner;
let toastTimer;
let currentTable;
let refreshInProgress = false;
let installPrompt;
let installed = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

const t = key => {
  const index = language === 'ml' ? 1 : 0;
  return appearance.captions?.[key]?.[index] || messages[key]?.[index] || key;
};
const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const label = key => esc(t(key).replaceAll('{appName}', appearance.name));
const isAdmin = () => data?.account.role === 'admin';
const isOwner = () => data?.account.role === 'owner';
const reminderAccount = () => data?.account.role === 'home' ? data.account.tenant + ':' + data.account.id : '';
const pushAvailable = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const assetUrl = (resource, download = false) => {
  const query = new URLSearchParams();
  if (data?.account.tenant) query.set('masjid', data.account.tenant);
  if (download) query.set('download', '');
  return '/api/' + resource + (query.size ? '?' + query : '');
};
const house = id => data.homes.find(home => home.id === id);
const eventFor = id => data.events.find(event => event.id === id);
const fieldLabel = field => language === 'ml' && field.labelMl ? field.labelMl : field.label;
const formatDate = (date, time = false) => {
  const value = new Date(date);
  return Number.isNaN(value.getTime()) ? '—' : new Intl.DateTimeFormat(language === 'ml' ? 'ml-IN' : 'en-IN', {
    dateStyle: 'medium', ...(time ? { timeStyle: 'short' } : {}), timeZone: 'Asia/Kolkata'
  }).format(value);
};
const eventDate = event => event.date + 'T' + (event.time || '00:00') + '+05:30';
const icon = name => `<span class="icon" aria-hidden="true">${icons[name] || '✦'}</span>`;
const button = (key, action, attrs = '', style = 'secondary', symbol = '') => `<button type="button" class="btn ${style}" data-action="${action}" ${attrs}>${symbol ? icon(symbol) : ''}${label(key)}</button>`;
const navButton = key => {
  const active = page === key || (key === 'directory' && page === 'household');
  return `<button type="button" class="nav-button ${active ? 'active' : ''}" data-action="nav" data-key="${key}" ${active ? 'aria-current="page"' : ''}>${icon(key)}${label(key)}</button>`;
};
const masjidProfile = () => data?.masjid || {};
function masjidName() {
  const { name, nameMl } = masjidProfile();
  return (language === 'ml' ? nameMl || name : name || nameMl) || t('brand');
}
const appearanceAsset = file => file + '?v=' + encodeURIComponent(appearance.revision || 'default');
const brandSymbol = () => appearance.hasLogo ?
  `<img class="brand-icon custom-brand-icon" src="${appearanceAsset('/app-logo-192.png')}" width="45" height="45" alt="">` :
  '<span class="brand-icon" aria-hidden="true"><i></i></span>';
const brand = () => `<div class="brand">${brandSymbol()}<span><strong>${esc(appearance.name)}</strong><small>${label('appTagline')}</small></span></div>`;
const languageToggle = () => `<div class="languages"><button type="button" data-action="language" data-key="en" aria-pressed="${language === 'en'}" lang="en">English</button><button type="button" data-action="language" data-key="ml" aria-pressed="${language === 'ml'}" lang="ml">മലയാളം</button></div>`;
const installButton = () => installed ? '' : button('installApp', 'install', '', 'secondary');
const art = () => `<div class="mosque-art" aria-hidden="true"><i class="moon"></i><i class="star s1">✦</i><i class="star s2">✦</i><i class="star s3">✧</i><div class="mosque"><i class="tower left"></i><i class="tower right"></i><i class="side left"></i><i class="side right"></i><i class="dome"></i><i class="building"></i><i class="door"></i><i class="window left"></i><i class="window right"></i></div></div>`;

async function api(resource, method = 'GET', body) {
  const headers = {};
  if (data?.account.tenant) headers['X-Mahallu-Tenant'] = data.account.tenant;
  if (method !== 'GET') headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/' + resource, {
    method, headers, ...(method === 'GET' ? {} : { body: JSON.stringify(body || {}) })
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || 'serverError'), { row: result.row });
  return result;
}

function notification(key, value, row) {
  const message = t(key).replace('{value}', value ?? '');
  return row ? t('importRow').replace('{value}', row) + ' · ' + message : message;
}

function notify(key, error = false, value, row) {
  clearTimeout(toastTimer);
  const modalToast = dialog.open && dialog.querySelector('.modal-toast');
  if (modalToast) {
    toast.className = '';
    modalToast.textContent = notification(key, value, row);
    modalToast.hidden = false;
    modalToast.classList.toggle('error', error);
    toastTimer = setTimeout(() => { modalToast.hidden = true; }, 4200);
    return;
  }
  toast.dataset.key = key;
  toast.dataset.value = value ?? '';
  toast.dataset.row = row ?? '';
  toast.textContent = notification(key, value, row);
  toast.className = error ? 'show error' : 'show';
  toastTimer = setTimeout(() => { toast.className = ''; }, 4200);
}

function handleError(error) {
  if (error.message === 'signInFirst') {
    data = null;
    if (dialog.open) dialog.close();
    render();
  }
  if (error.message === 'masjidChanged') {
    dialog.open && dialog.close();
    api('state').then(next => { data = next; page = 'dashboard'; filters = {}; render(); }).catch(handleError);
  }
  notify(messages[error.message] ? error.message : 'serverError', true, undefined, error.row);
}

function loginView() {
  return `<div class="login-layout">
    <section class="login-hero">
      ${brand()}
      <div class="hero-copy"><div class="eyebrow"><span></span>${label('greeting')}</div><h1>${label('community')}</h1><p>${label('communityCopy')}</p></div>
      ${appearance.hasHero ? `<img class="login-hero-image" src="${appearanceAsset('/app-hero')}" alt="">` : art()}
      <div class="hero-footer"><span>✦</span> ${esc(appearance.name)} · ${label('management')}</div>
    </section>
    <section class="login-side">
      <div class="login-tools">${brand()}${languageToggle()}</div>
      ${appearance.hasHero ? `<img class="mobile-sign-in-image" src="${appearanceAsset('/app-hero')}" alt="">` : ''}
      <div class="login-center"><div class="login-card">
        <div class="login-emblem">${brandSymbol()}</div>
        <h2>${label('welcome')}</h2><p>${label('signinCopy')}</p>
        <div class="portal-tabs" aria-label="${label('signinCopy')}">
          ${['admin', 'home'].map(value => `<button type="button" data-action="role" data-key="${value}" aria-pressed="${role === value}">${icon(value === 'admin' ? 'settings' : 'homes')}${label(value + 'Portal')}</button>`).join('')}
        </div>
        <form id="login" class="form-grid">
          ${input('username', role === 'admin' ? 'username' : 'familyUsername', '', 'text', 'required maxlength="64" autocomplete="username"')}
          <label class="control full"><span>${label('password')}</span><div class="password-wrap"><input required maxlength="128" name="password" type="password" autocomplete="current-password"><button type="button" class="password-toggle" data-action="password" aria-label="${label('showPassword')}" title="${label('showPassword')}">◉</button></div></label>
          <button class="btn primary login-submit" type="submit">${label('signIn')} <span aria-hidden="true">→</span></button>
        </form>
        ${installed ? '' : `<div class="login-install">${installButton()}</div>`}
        <div class="login-install">${button('watchDemo', 'demo', '', 'secondary')}</div>
        <div class="login-help">${label('loginHelp')}</div>
      </div></div>
    </section>
  </div>`;
}

function render() {
  if (data?.appearance) appearance = data.appearance;
  if (appliedAppearance !== appearance.revision) {
    appliedAppearance = appearance.revision;
    const iconSource = appearance.hasLogo ? appearanceAsset('/app-logo-192.png') : '/icon-192.png';
    document.querySelector('#appearance-styles')?.setAttribute('href', appearanceAsset('/appearance.css'));
    document.querySelector('#app-icon')?.setAttribute('href', iconSource);
    document.querySelector('#touch-icon')?.setAttribute('href', iconSource);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', appearance.primary);
    document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', appearance.name);
    document.querySelector('meta[name="application-name"]')?.setAttribute('content', appearance.name);
  }
  document.documentElement.lang = language;
  document.title = appearance.name;
  if (data === undefined) { app.innerHTML = `<p class="loading">${label('loading')}</p>`; return; }
  if (!data) { app.innerHTML = loginView(); return; }
  if (isOwner()) { app.innerHTML = ownerView(); return; }
  if (page === 'household' && !house(selectedHomeId)) page = 'directory';
  const links = isAdmin() ? ['dashboard', 'directory', 'events', 'tokens', 'donations', 'messagesInbox', 'fields'] :
    ['dashboard', 'family', 'events', 'tokens', 'donations', 'messagesInbox', 'library'];
  const displayName = isAdmin() ? t('admin') : house(data.account.id)?.name || data.account.username;
  app.innerHTML = `<div class="shell"><aside class="sidebar ${menuOpen ? 'open' : ''}">
    ${brand()}<nav>${links.map(navButton).join('')}</nav>
    <div class="sidebar-bottom">${data.account.owner ? `<button type="button" class="nav-button" data-action="owner-exit">← ${label('ownerPortal')}</button>` : ''}
    ${installed ? '' : `<button type="button" class="nav-button" data-action="install"><span class="icon" aria-hidden="true">↓</span>${label('installApp')}</button>`}${navButton('settings')}<button type="button" class="nav-button" data-action="logout">${icon('logout')}${label('logout')}</button></div>
  </aside>${menuOpen ? '<button class="menu-overlay" data-action="menu" aria-label="' + label('close') + '"></button>' : ''}
  <div class="workspace"><header class="topbar">
    <button type="button" class="mobile-menu" data-action="menu" aria-label="${label('menu')}" aria-expanded="${menuOpen}">${icon('menu')}</button>
    <div class="portal-context"><span class="portal-name">${label(isAdmin() ? 'adminPortal' : 'homePortal')}</span>
    ${masjidProfile().name || masjidProfile().nameMl ? `<small>${esc(masjidName())}</small>` : ''}</div>
    <div class="topbar-right">${languageToggle()}<button type="button" class="profile" data-action="nav" data-key="settings" aria-label="${label('settings')}"><span class="avatar">${esc(Array.from(data.account.username)[0]?.toUpperCase())}</span><span>${esc(displayName)}</span></button></div>
  </header><main id="main">${({ dashboard, directory, household, family, events, tokens, fields, settings, library, donations, messagesInbox })[page]()}</main></div></div>`;
}

function organizationName(org) {
  return (language === 'ml' ? org.nameMl || org.name : org.name || org.nameMl) || t('brand');
}

function ownerView() {
  const links = ['dashboard', 'ownerMasjids', 'library', 'settings'];
  return `<div class="shell"><aside class="sidebar ${menuOpen ? 'open' : ''}">${brand()}<nav>${links.map(key =>
    `<button type="button" class="nav-button ${ownerPage === key ? 'active' : ''}" data-action="owner-nav" data-key="${key}" ${ownerPage === key ? 'aria-current="page"' : ''}>${icon(key === 'ownerMasjids' ? 'homes' : key)}${label(key)}</button>`).join('')}</nav>
    <div class="sidebar-bottom"><button type="button" class="nav-button" data-action="logout">${icon('logout')}${label('logout')}</button></div>
    </aside>${menuOpen ? '<button class="menu-overlay" data-action="menu" aria-label="' + label('close') + '"></button>' : ''}
    <div class="workspace"><header class="topbar">
      <button type="button" class="mobile-menu" data-action="menu" aria-label="${label('menu')}" aria-expanded="${menuOpen}">${icon('menu')}</button>
      <span class="portal-name">${label('ownerPortal')}</span><div class="topbar-right">${languageToggle()}</div>
    </header><main>${({ dashboard: ownerOverview, ownerMasjids, library, appearance: ownerAppearance, settings: ownerSettings })[ownerPage]()}</main></div></div>`;
}

function ownerOverview() {
  const orgs = data.organizations;
  return heading('dashboard', button('ownerMasjids', 'owner-nav', 'data-key="ownerMasjids"', 'primary')) +
    `<div class="stats">${stat('ownerMasjids', orgs.length, 'mint')}${stat('homes', orgs.reduce((total, org) => total + org.homes, 0), 'blue')}
      ${stat('members', orgs.reduce((total, org) => total + org.members, 0), 'lilac')}</div>`;
}

function ownerMasjids() {
  return heading('managedMasjids', button('addMasjid', 'owner-add', '', 'primary', 'addHome')) +
    `<div class="house-grid section-space">${data.organizations.map(org => {
      const attrs = `data-org="${org.id}"`;
      return `<article class="panel post-body owner-card"><div class="house-card-top"><span class="stat-icon mint">${icon('homes')}</span><span class="pill ${org.adminAccess ? 'mint' : 'gold'}">${label(org.adminAccess ? 'accessGranted' : 'accessDisabled')}</span></div>
        <h2>${esc(organizationName(org))}</h2><p class="meta">${label('adminUsername')} · ${esc(org.adminUsername)}</p>
        <p class="meta">${org.homes} ${label('homes')} · ${org.members} ${label('members')}</p>
        <div class="heading-actions">${button(org.adminAccess ? 'revokeAccess' : 'grantAccess', 'owner-access', `${attrs} data-granted="${!org.adminAccess}"`, org.adminAccess ? 'plain danger-text' : 'primary')}
        ${button('openMasjid', 'owner-open', attrs)}${button('editMasjid', 'owner-profile', attrs)}
        ${button('resetAdmin', 'owner-edit', attrs)}${button('delete', 'owner-delete', attrs, 'plain danger-text')}</div></article>`;
    }).join('')}</div>`;
}

function ownerSettings() {
  return heading('settings') + `<section class="panel settings-panel"><h2>${label('ownerCredentials')}</h2><form id="owner-account" class="form-grid">
      ${input('username', 'username', data.account.username, 'text', 'required minlength="2" maxlength="64" autocomplete="username"')}
      ${input('currentPassword', 'currentPassword', '', 'password', 'required maxlength="128" autocomplete="current-password"')}
      ${input('password', 'newPassword', '', 'password', 'minlength="8" maxlength="128" autocomplete="new-password"')}
      <p class="hint full">${label('optionalPassword')}</p>
      <div class="full"><button class="btn primary" type="submit">${label('save')}</button></div>
    </form></section>`;
}

function ownerAppearance() {
  const picture = (key, file, show, removeKey) => `<div class="appearance-image control"><label><span>${label(key)}</span>
    <input type="file" name="${file}" accept="image/png,image/jpeg,image/webp,image/gif"></label>
    ${show ? `<img src="${appearanceAsset(file === 'logo' ? '/app-logo-192.png' : '/app-hero')}" alt="${label(key)}">${checkbox(removeKey, removeKey)}` : ''}</div>`;
  const saveButton = `<div class="full"><button class="btn primary" type="submit">${label('save')}</button></div>`;
  const panels = [
    ['appIdentity', `<form data-appearance-form="branding" class="form-grid">
      ${input('name', 'appName', appearance.name, 'text', 'required maxlength="60"', true)}
      ${picture('appLogo', 'logo', appearance.hasLogo, 'removeLogo')}${saveButton}</form>`],
    ['appearanceColors', `<form data-appearance-form="branding" class="form-grid">
      <div class="appearance-colors full">${input('primary', 'primaryColor', appearance.primary, 'color')}
        ${input('background', 'backgroundColor', appearance.background, 'color')}${input('accent', 'accentColor', appearance.accent, 'color')}</div>${saveButton}</form>`],
    ['signInScreen', `<form data-appearance-form="branding" class="form-grid">
      ${picture('signInImage', 'hero', appearance.hasHero, 'removeSignInImage')}${saveButton}</form>`],
    ['captions', captionEditor()]
  ];
  return heading('appearance') + `<nav class="appearance-nav" aria-label="${label('appearance')}">
    ${panels.map(([key]) => button(key, 'appearance-section', `data-key="${key}" aria-pressed="${appearanceSection === key}"`)).join('')}
    </nav>${panels.map(([key, content]) => `<section class="panel settings-panel" data-appearance-panel="${key}" ${appearanceSection === key ? '' : 'hidden'}>
      <h2>${label(key)}</h2>${content}</section>`).join('')}`;
}

const captionGroups = [
  ['signInScreen', /^(brand|management|appTagline|community|communityCopy|welcome|signinCopy|adminPortal|homePortal|familyUsername|showPassword|hidePassword|signIn|signingIn|loginHelp|badLogin|familyLoginAmbiguous|signInFirst|install\w*|rateLimit)$/],
  ['captionNavigation', /^(menu|dashboard|directory|family|overview\w*|communityGraphs|familyGraphs|financeCategories|upcoming|latest|viewAll|quickActions|greeting|backToDirectory|logout)$/],
  ['captionHouseholds', /^(homes?|members?|addHome|addMember|noHomes|noMembers|allHomes|allWards|search|number|houseName|address|ward|contact|phone|finance|zakat|name|age|gender|male|female|other|relation|blood|occupation|marital|single|married|divorced|widowed|household|study|school|higherSecondary|vocational|undergraduate|postgraduate|notStudying|unspecified|fields|customFields|builtIn\w*|hideField|restoreField|fieldHidden|fieldRestored|confirmBuiltInField|confirmField|addField|label|labelMl|target|type|text|checkbox|select|options|import\w*)$/],
  ['events', /^(events|newPost|noEvents|kind|event|notice|title|date|time|venue|description|poster|download|removePoster|published|live|draft|programmeEnd\w*|programmeReminder\w*|enableReminders|disableReminders|reminder\w*|eventTime|confirmEvent)$/],
  ['tokens', /^(tokens|requests|release|createTokenEvent|selectTokenEvent|noToken\w*|tokensReleased|publishFirst|futureDeadline|deadline\w*|food|limit\w*|perHome|perMember|apply|submit|receipt|passNumber|searchPassNumber|activePasses|passHistory|foodQr|downloadQr|scan\w*|startCamera|tokenCount|total|submittedAt|status|pending|verified|redeemed|closed|alreadyApplied|registerMember|allEvents|allStatuses|applied)$/],
  ['captionOwner', /^(owner\w*|managedMasjids|addMasjid|adminUsername\w*|openMasjid|resetAdmin\w*|grantAccess|revokeAccess|access\w*|adminAccessDisabled|masjid\w*|account\w*|settings|credentials|registration|email|publicProfile|app\w*|appearance\w*|signInScreen|primaryColor|backgroundColor|accentColor|removeLogo|removeSignInImage|brandingImageSize|caption\w*|searchCaptions|currentPassword|newPassword|optionalPassword|wrongPassword|passwordLength)$/],
  ['donations', /^(donation\w*|donor|donateProgramme|addDonation|generalDonation|confirmed|rejected|noDonations)$/],
  ['messagesInbox', /^(messagesInbox|newMessage|message\w*|sendMessage|updatedAt|noMessages)$/],
  ['library', /^(library\w*|dhikr|kitab|quran)$/],
  ['captionGeneral', /.*/]
];

function captionEditor() {
  const groups = new Map(captionGroups.map(([key]) => [key, []]));
  for (const entry of Object.entries(messages)) {
    const group = captionGroups.find(([, pattern]) => pattern.test(entry[0]))[0];
    groups.get(group).push(entry);
  }
  return `<p class="meta section-space">${label('captionsHelp')}</p>
    ${input('caption-search', 'searchCaptions', '', 'search', 'data-caption-search')}
    <div class="caption-list">${[...groups].map(([group, entries]) => `<details class="caption-group" data-caption-group="${group}" ${group === openCaptionGroup ? 'open' : ''}>
      <summary>${label(group)}</summary>
      <form data-appearance-form="captions" data-group="${group}">
        ${entries.map(([key, defaults]) => `<div class="caption-row" data-caption="${key}">
        <h3>${esc(defaults[0])}</h3>
        ${['en', 'ml'].map((code, index) => `<label class="control"><span lang="${code}">${code === 'en' ? 'English' : 'മലയാളം'}</span>
        <textarea name="${key}-${code}" maxlength="1500" lang="${code}" placeholder="${esc(defaults[index])}">${esc(appearance.captions?.[key]?.[index] || '')}</textarea></label>`).join('')}</div>`).join('')}
        <button class="btn primary" type="submit">${label('save')}</button>
      </form></details>`).join('')}</div>`;
}

const pdfUrl = (id, download = false) => assetUrl('library/' + id + '/pdf', download);
const libraryTitle = doc => language === 'ml' ? doc.titleMl || doc.title : doc.title;

function library() {
  const documents = (data.library || []).filter(doc => !libraryFilter || doc.category === libraryFilter);
  return heading('library', isOwner() ? button('libraryUpload', 'library-form', '', 'primary', 'addHome') : '') +
    `<nav class="appearance-nav" aria-label="${label('libraryCategory')}">${['', ...libraryCategories].map(category =>
      button(category || 'libraryAll', 'library-filter', `data-key="${category}" aria-pressed="${category === libraryFilter}"`)).join('')}</nav>` +
    (documents.length ? `<div class="house-grid">${documents.map(doc => {
      const attrs = `data-id="${doc.id}"`;
      const manage = isOwner() ? button('edit', 'library-form', attrs, 'plain') + button('delete', 'library-delete', attrs, 'plain danger-text') : '';
      return `<article class="panel post-body library-card"><span class="pill mint">${label(doc.category)}</span><h2>${esc(libraryTitle(doc))}</h2>
        ${doc.description ? `<p class="meta">${esc(doc.description)}</p>` : ''}
        <div class="heading-actions">${button('libraryOpen', 'library-preview', attrs, 'primary')}${manage}</div></article>`;
    }).join('')}</div>` : `<div class="panel">${empty('libraryNoDocuments', 'library')}</div>`);
}

function openLibraryPreview(_, id) {
  const doc = data.library?.find(item => item.id === id);
  if (!doc) return;
  const link = esc(pdfUrl(doc.id));
  openDialog(libraryTitle(doc), `<div class="heading-actions section-space">
    <a class="btn secondary" href="${link}" target="_blank" rel="noopener">${label('libraryOpenTab')}</a>
    <a class="btn secondary" href="${esc(pdfUrl(doc.id, true))}" download>${label('libraryDownload')}</a></div>
    <iframe class="library-pdf" src="${link}" title="${esc(libraryTitle(doc))}"></iframe>`, { action: 'library-preview', id });
}

function openLibraryForm(_, id) {
  if (!isOwner()) return;
  const doc = data.library?.find(item => item.id === id) || {};
  openDialog(t(id ? 'edit' : 'libraryUpload'), `<form id="library-form" class="form-grid">
    ${input('title', 'title', doc.title, 'text', 'required maxlength="150"')}
    ${input('titleMl', 'libraryTitleMl', doc.titleMl, 'text', 'maxlength="150"')}
    ${select('category', 'libraryCategory', doc.category, choices(...libraryCategories), true)}
    ${textarea('description', 'description', doc.description)}
    <label class="control full"><span>${label(id ? 'libraryReplacePdf' : 'libraryPdfFile')}</span>
      <input type="file" name="pdf" accept=".pdf,application/pdf" ${id ? '' : 'required'}></label>
    ${formButtons(id ? 'save' : 'libraryUpload')}</form>`, { action: 'library-form', id });
}

function openLibraryDelete(_, id) {
  if (!isOwner()) return;
  const doc = data.library?.find(item => item.id === id);
  if (!doc) return;
  openDialog(t('confirmDelete'), `<form id="library-delete"><p class="modal-intro"><strong>${esc(libraryTitle(doc))}</strong></p>
    <p class="modal-intro">${label('libraryConfirmDelete')}</p><div class="modal-buttons">${button('cancel', 'close')}
    <button type="submit" class="btn danger">${label('delete')}</button></div></form>`, { action: 'library-delete', id });
}

function openOrganizationForm(editId) {
  const org = editId && data.organizations.find(item => item.id === editId);
  openDialog(t(org ? 'resetAdmin' : 'addMasjid'), `<form id="owner-masjid" class="form-grid">
    ${org ? `<p class="modal-intro full"><strong>${esc(organizationName(org))}</strong><br>${label('resetAdminHelp')}</p>` :
      input('name', 'masjidName', '', 'text', 'required maxlength="150"', true)}
    ${input('username', 'adminUsername', org?.adminUsername, 'text', 'required minlength="2" maxlength="64" autocomplete="off"')}
    ${input('password', 'password', '', 'password', 'required minlength="4" maxlength="128" autocomplete="new-password"')}
    ${formButtons()}`, { action: org ? 'owner-edit' : 'owner-add', id: editId });
}

function openMasjidManagement(action, id) {
  if (!isOwner()) return;
  const org = data.organizations.find(item => item.id === id);
  if (!org) return;
  if (action === 'owner-profile') {
    openDialog(t('editMasjid'), `<form id="masjid-owner-edit" class="form-grid">
      ${input('name', 'masjidName', org.name, 'text', 'required maxlength="150"')}
      ${input('nameMl', 'masjidNameMl', org.nameMl, 'text', 'maxlength="150"')}
      ${formButtons()}</form>`, { action, id });
  } else {
    openDialog(t('deleteMasjid'), `<form id="masjid-owner-delete">
      <p class="modal-intro"><strong>${esc(organizationName(org))}</strong></p>
      <p class="modal-intro">${label('deleteMasjidWarning')}</p>
      <div class="modal-buttons">${button('cancel', 'close')}<button type="submit" class="btn danger">${label('delete')}</button></div>
      </form>`, { action, id });
  }
}

function heading(key, action = '') {
  return `<div class="page-heading"><h1>${label(key)}</h1><div class="heading-actions">${action}</div></div>`;
}
const empty = (key, symbol = 'dashboard') => `<div class="empty">${icon(symbol)}<p>${label(key)}</p></div>`;
const stat = (key, value, tone) => `<article class="stat"><div class="stat-icon ${tone}">${icon(key)}</div><strong>${value}</strong><span>${label(key)}</span></article>`;
const activeEvents = () => data.events.filter(event => event.published && event.tokens && !event.ended && !data.tokens.some(token => token.event_id === event.id) && Date.parse(event.deadline + '+05:30') > Date.now());
function programmePasses(ended) {
  const endedEvents = new Set(data.events.filter(event => event.ended).map(event => event.id));
  return data.tokens.filter(token => endedEvents.has(token.event_id) === ended);
}
const upcomingEvents = () => data.events.filter(event => event.kind === 'event' && event.published && Date.parse(eventDate(event)) >= Date.now());
const maritalStatuses = ['married', 'single', 'divorced', 'widowed', 'other'];
const studyLevels = ['school', 'higherSecondary', 'vocational', 'undergraduate', 'postgraduate', 'notStudying', 'other'];

function categoryCounts(records, field, order) {
  const counts = new Map();
  for (const record of records) {
    const value = record[field]?.trim();
    const key = order ? (order.includes(value) ? value : 'unspecified') : value?.toLocaleLowerCase() || '';
    const caption = order ? t(key) : value || t('unspecified');
    const entry = counts.get(key) || { caption, count: 0 };
    entry.count++;
    counts.set(key, entry);
  }
  if (order) {
    return [...order, 'unspecified'].filter(key => counts.has(key) || key === 'married')
      .map(key => counts.get(key) || { caption: t(key), count: 0 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.caption.localeCompare(b.caption));
}

function barChart(title, records, field, tone, order, emptyKey) {
  const categories = records.length ? categoryCounts(records, field, order) : [];
  const total = new Intl.NumberFormat(language === 'ml' ? 'ml-IN' : 'en-IN');
  return `<article class="panel chart-card chart-${tone}"><div class="chart-head"><h3>${label(title)}</h3><span aria-hidden="true" class="chart-mark"></span></div>
    ${categories.length ? `<ul class="chart-bars">${categories.map(({ caption, count }) => {
      const percent = Math.round(count * 100 / records.length);
      return `<li><div class="chart-label"><span>${esc(caption)}</span><strong>${total.format(count)} <small>${total.format(percent)}%</small></strong></div>
      <progress aria-label="${esc(caption)}" value="${count}" max="${records.length}"></progress></li>`;
    }).join('')}</ul>` : empty(emptyKey, 'dashboard')}</article>`;
}

function dashboardCharts() {
  const charts = [
    ['member', 'marital', 'marital', data.members, 'plum', maritalStatuses, 'noMembers'],
    ['home', 'finance', 'financeCategories', data.homes, 'amber', null, 'noHomes'],
    ['member', 'study', 'study', data.members, 'sky', studyLevels, 'noMembers']
  ].filter(([target, field]) => !fieldHidden(target, field));
  if (!charts.length) return '';
  return `<section class="dashboard-charts"><h2>${label(isAdmin() ? 'communityGraphs' : 'familyGraphs')}</h2>
    <div class="chart-grid">${charts.map(([, field, title, records, tone, order, emptyKey]) =>
      barChart(title, records, field, tone, order, emptyKey)).join('')}</div></section>`;
}

function dashboard() {
  const upcoming = upcomingEvents();
  const quick = [
    ['addHome', 'homes', 'homes'], ['newPost', 'events', 'events'], ['addField', 'fields', 'fields']
  ];
  return `<section class="overview-heading"><div><h1>${label('greeting')}</h1><p>${label(isAdmin() ? 'overviewAdmin' : 'overviewHome')}</p></div><span class="overview-date">${formatDate(new Date())}</span></section>
    ${masjidDetails()}
    ${isAdmin() ? '' : programmeReminders()}
    <div class="stats">${isAdmin() ? stat('homes', data.homes.length, 'mint') : ''}${stat('members', data.members.length, 'blue')}${stat('upcoming', upcoming.length, 'gold')}${stat('requests', isAdmin() ? programmePasses(false).length : data.tokens.length, 'lilac')}</div>
    ${dashboardCharts()}
    ${!isAdmin() ? activeEvents().map(applicationCard).join('') : ''}
    <div class="dashboard-grid">
      <section class="panel"><div class="panel-heading"><h2>${label('latest')}</h2>${button('viewAll', 'nav', 'data-key="events"', 'plain')}</div>
        ${data.events.filter(event => event.published).slice(0, 4).map(event => `<button type="button" class="update-row" data-action="post" data-id="${event.id}"><span class="stat-icon ${event.kind === 'event' ? 'mint' : 'gold'}">${icon(event.kind === 'event' ? 'events' : 'notice')}</span><span><strong>${esc(event.title)}</strong><small>${event.kind === 'event' ? esc(formatDate(eventDate(event))) : label('notice')}</small></span><span class="chevron" aria-hidden="true">›</span></button>`).join('') || empty('noEvents', 'events')}
      </section>
      <section class="panel"><div class="panel-heading"><h2>${label('quickActions')}</h2></div><div class="quick-list">
        ${isAdmin() ? quick.map(([key, resource, symbol]) => `<button type="button" class="quick-button" data-action="form" data-resource="${resource}">${icon(symbol)}<span>${label(key)}</span><span aria-hidden="true">+</span></button>`).join('') :
          ['family', 'events', 'tokens', 'library', 'settings'].map(key => `<button type="button" class="quick-button" data-action="nav" data-key="${key}">${icon(key)}<span>${label(key)}</span><span aria-hidden="true">›</span></button>`).join('')}
      </div></section>
    </div>`;
}

function programmeReminders() {
  const today = data.events.filter(event => event.today && !event.ended && event.published)
    .sort((a, b) => a.time.localeCompare(b.time));
  const enabled = pushAvailable() && Notification.permission === 'granted' && localStorage.getItem('mahallu-reminder-account') === reminderAccount();
  return `<section class="panel section-space"><div class="panel-heading"><h2>${label('programmeReminders')}</h2>
    ${button(enabled ? 'disableReminders' : 'enableReminders', 'programme-reminders', `data-enabled="${enabled}"`)}</div>
    ${today.map(event => `<button type="button" class="update-row" data-action="post" data-id="${event.id}">
      <span class="stat-icon gold">${icon('events')}</span><span><strong>${esc(event.title)}</strong>
      <small>${label('programmeReminder')} · ${esc(formatDate(eventDate(event), true))}${event.venue ? ' · ' + esc(event.venue) : ''}</small></span><span class="chevron" aria-hidden="true">›</span>
    </button>`).join('')}</section>`;
}

async function updatePhoneReminders(control) {
  if (!pushAvailable()) { notify('reminderUnsupported', true); return; }
  const account = reminderAccount();
  const enabled = control.dataset.enabled === 'true';
  control.disabled = true;
  try {
    if (!enabled && await Notification.requestPermission() !== 'granted') throw new Error('reminderPermission');
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (enabled) {
      if (subscription) {
        await api('push-subscription', 'DELETE', { endpoint: subscription.endpoint });
        await subscription.unsubscribe().catch(() => {});
      }
      localStorage.removeItem('mahallu-reminder-account');
      notify('reminderDisabled');
    } else {
      const key = data?.pushKey;
      if (!key || account !== reminderAccount()) return;
      const base64 = key.replaceAll('-', '+').replaceAll('_', '/');
      const applicationServerKey = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
      subscription ||= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
      if (account !== reminderAccount()) return;
      await api('push-subscription', 'PUT', { ...subscription.toJSON(), language });
      localStorage.setItem('mahallu-reminder-account', account);
      notify('reminderEnabled');
    }
    render();
  } catch (error) {
    handleError(messages[error.message] ? error : new Error('reminderUnsupported'));
  } finally {
    control.disabled = false;
  }
}

function openReminderDestination() {
  if (data?.account.role !== 'home') return;
  const url = new URL(location.href);
  const id = Number(url.searchParams.get('programme'));
  const tenant = url.searchParams.get('masjid');
  if (!id || tenant !== data.account.tenant || !eventFor(id)) return;
  url.searchParams.delete('programme');
  url.searchParams.delete('masjid');
  history.replaceState(null, '', url);
  openPost(id);
}

const homeColumns = [['number', 'number'], ['houseName', 'name'], ['ward', 'ward'], ['contact', 'contact'], ['phone', 'phone'], ['address', 'address'], ['finance', 'finance'], ['zakat', 'zakat']];
const memberColumns = [['name', 'name'], ['number', row => house(row.home_id)?.number], ['age', 'age'], ['gender', row => row.gender && t(row.gender)], ['relation', 'relation'], ['phone', 'phone'], ['blood', 'blood'], ['occupation', 'occupation'], ['marital', row => row.marital && t(row.marital)], ['study', row => row.study && t(row.study)]];
const builtInColumns = { home: homeColumns, member: memberColumns };
const fieldHidden = (target, key) => data.hiddenFields?.[target]?.includes(key) || false;
function recordColumns(target, skip = 0) {
  return [...builtInColumns[target].slice(skip).filter(([key]) => !fieldHidden(target, key)), ...customColumns(target)];
}
const customColumns = target => data.fields.filter(field => field.target === target).map(field => [() => fieldLabel(field), row => field.type === 'checkbox' ? t(row.extra?.[field.id] ? 'yes' : 'no') : row.extra?.[field.id]]);
const colLabel = key => typeof key === 'function' ? key() : t(key);
const colValue = (row, key) => typeof key === 'function' ? key(row) : row[key];
function table(columns, rows, actions, noData) {
  currentTable = { columns, rows };
  return rows.length ? `<div class="table-scroll" tabindex="0"><table><thead><tr>${columns.map(([key]) => `<th scope="col">${esc(colLabel(key))}</th>`).join('')}${actions ? `<th class="no-print" scope="col">${label('actions')}</th>` : ''}</tr></thead>
    <tbody>${rows.map(row => `<tr>${columns.map(([, key]) => {
      const value = colValue(row, key);
      return `<td>${esc(value === '' || value == null ? '—' : value)}</td>`;
    }).join('')}${actions ? `<td class="no-print">${actions(row)}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : empty(noData, 'directory');
}

const printExport = () => button('export', 'export') + button('print', 'print');

function householdCard(home, count) {
  return `<button type="button" class="house-card panel" data-action="open-house" data-id="${home.id}">
    <span class="house-card-top"><span class="stat-icon mint">${icon('homes')}</span><span class="pill mint">${esc(home.number)}</span></span>
    <strong>${esc(home.name)}</strong>
    ${home.ward ? `<span class="house-card-meta">${label('ward')} · ${esc(home.ward)}</span>` : ''}
    <span class="house-card-bottom"><span>${icon('members')} ${count} ${label(count === 1 ? 'member' : 'members')}</span><span aria-hidden="true">→</span></span>
  </button>`;
}

function directory() {
  const wards = [...new Set(data.homes.map(home => home.ward).filter(Boolean))].sort();
  const byHome = new Map();
  for (const member of data.members) {
    if (!byHome.has(member.home_id)) byHome.set(member.home_id, []);
    byHome.get(member.home_id).push(member);
  }
  const search = filters.search?.trim().toLocaleLowerCase();
  const rows = data.homes.filter(home => {
    if (!fieldHidden('home', 'ward') && filters.ward && home.ward !== filters.ward) return false;
    if (!search) return true;
    return [home, ...(byHome.get(home.id) || [])].some(row =>
      [...Object.values(row), ...Object.values(row.extra || {})].join(' ').toLocaleLowerCase().includes(search));
  });
  const columns = recordColumns('home');
  return heading('directory', templateLink() + button('importHomes', 'import') +
    button('addHome', 'form', 'data-resource="homes"', 'primary', 'addHome')) +
    `<section class="panel directory-tools section-space"><div class="filters">${input('search', 'search', filters.search, 'search', 'data-filter')}${fieldHidden('home', 'ward') ? '' : select('ward', 'ward', filters.ward, wards.map(ward => [ward, ward]), false, 'data-filter', 'allWards')}</div>
    <div class="heading-actions">${printExport()}</div></section>
    <div id="table-result"><div class="no-print">${rows.length ? `<div class="house-grid">${rows.map(home => householdCard(home, byHome.get(home.id)?.length || 0)).join('')}</div>` : `<div class="panel">${empty('noHomes', 'homes')}</div>`}</div>
    <div class="print-only">${table(columns, rows, null, 'noHomes')}</div></div>`;
}

function descriptionList(columns, row) {
  return `<dl class="details">${columns.map(([key, field]) => `<div><dt>${esc(colLabel(key))}</dt><dd>${esc(colValue(row, field) || '—')}</dd></div>`).join('')}</dl>`;
}

function household() {
  const home = house(selectedHomeId);
  const members = data.members.filter(member => member.home_id === home.id);
  currentTable = { columns: recordColumns('member'), rows: members };
  const homeAttrs = `data-resource="homes" data-id="${home.id}"`;
  return `<div class="house-back no-print">${button('backToDirectory', 'back-directory', '', 'plain')}</div>
    <div class="page-heading"><div><span class="pill mint">${esc(home.number)}</span><h1>${esc(home.name)}</h1></div><div class="heading-actions">
    ${button('edit', 'form', homeAttrs)}${button('delete', 'remove', homeAttrs, 'plain danger-text')}</div></div>
    ${householdDetailsCard(home)}
    <section><div class="page-heading"><h2>${label('members')}</h2><div class="heading-actions">${printExport()}
    ${button('addMember', 'form', 'data-resource="members"', 'primary', 'addHome')}</div></div>
    ${memberCards(members)}</section>`;
}

function householdDetailsCard(home) {
  const columns = recordColumns('home', 2);
  return columns.length ? `<section class="panel section-space">${descriptionList(columns, home)}</section>` : '';
}

function memberCards(members) {
  if (!members.length) return `<div class="panel">${empty('noMembers', 'members')}</div>`;
  const columns = recordColumns('member', 2);
  return `<div class="house-grid">${members.map(member => {
    const attrs = `data-resource="members" data-id="${member.id}"`;
    const remove = isAdmin() ? button('delete', 'remove', attrs, 'plain danger-text') : '';
    return `<article class="panel member-card"><div class="panel-heading"><h3>${esc(member.name)}</h3><div class="row-actions">${button('edit', 'form', attrs, 'plain')}${remove}</div></div>${columns.length ? descriptionList(columns, member) : ''}</article>`;
  }).join('')}</div>`;
}

function masjidDetails() {
  const profile = masjidProfile();
  const columns = [['registration', 'registration'], ['address', 'address'], ['masjidContact', 'contact'], ['phone', 'phone'], ['email', 'email']]
    .filter(([, field]) => profile[field]);
  if (!columns.length && !profile.name && !profile.nameMl) return '';
  const details = columns.length ? descriptionList(columns, profile) : '';
  return `<section class="masjid-details panel section-space"><h2>${esc(masjidName())}</h2>${details}</section>`;
}

function family() {
  const home = house(data.account.id);
  const columns = recordColumns('home', 2);
  return heading('family') + `<section class="panel section-space"><div class="panel-heading"><h2>${esc(home.name)} <span class="pill mint">${esc(home.number)}</span></h2>${button('edit', 'form', `data-resource="homes" data-id="${home.id}"`)}</div>${columns.length ? descriptionList(columns, home) : ''}</section>
    <section><div class="page-heading"><h2>${label('members')}</h2>${button('addMember', 'form', 'data-resource="members"', 'primary', 'addHome')}</div>${memberCards(data.members)}</section>`;
}

function postCard(event) {
  return `<article class="panel post-card">${event.hasPoster ? `<img class="poster" src="${assetUrl('events/' + event.id + '/poster')}" loading="lazy" alt="${label('poster')}">` : `<div class="post-cover"><div class="stat-icon gold">${icon(event.kind === 'event' ? 'events' : 'notice')}</div></div>`}
    <div class="post-body"><div class="post-tags"><span class="pill mint">${label(event.kind)}</span>${isAdmin() ? `<span class="pill ${event.published ? 'mint' : 'gold'}">${label(event.published ? 'live' : 'draft')}</span>` : ''}</div>
    <h2>${esc(event.title)}</h2>${event.kind === 'event' ? `<p class="meta">${esc(formatDate(eventDate(event), true))}${event.venue ? ' · ' + esc(event.venue) : ''}</p>` : ''}
    <p class="post-preview">${esc(event.description)}</p>
    <div class="post-actions">${button('view', 'post', 'data-id="' + event.id + '"')}${isAdmin() ? button('edit', 'form', 'data-resource="events" data-id="' + event.id + '"', 'plain') + button('delete', 'remove', 'data-resource="events" data-id="' + event.id + '"', 'plain danger-text') : ''}</div></div></article>`;
}
function events() {
  return heading('events', isAdmin() ? button('newPost', 'form', 'data-resource="events"', 'primary', 'newPost') : '') +
    (data.events.length ? `<div class="cards">${data.events.map(postCard).join('')}</div>` : `<section class="panel">${empty('noEvents', 'events')}</section>`);
}

const donationStatuses = () => choices('pending', 'confirmed', 'rejected');
const formatRupees = paise => new Intl.NumberFormat(language === 'ml' ? 'ml-IN' : 'en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);

function donations() {
  const allDonations = data.donations || [];
  const fundKey = row => row.event_id ? 'event-' + row.event_id : row.programme ? 'previous-' + row.programme : 'general';
  const choices = [...new Map(allDonations.map(row => [fundKey(row), row.programme || t('generalDonation')]))];
  const rows = allDonations.filter(row => !filters.donationFund || fundKey(row) === filters.donationFund);
  const columns = [['donationAmount', row => formatRupees(row.paise)], ['event', row => row.programme || t('generalDonation')],
    ...(isAdmin() ? [['donor', 'donor']] : []), ['donationReference', 'reference'], ['submittedAt', row => formatDate(row.submitted, true)], ['status', row => t(row.status)]];
  const actions = isAdmin() ? row => `<select aria-label="${label('status')}" data-donation-status="${row.id}">${options(donationStatuses(), row.status)}</select>` : null;
  const total = rows.filter(row => row.status === 'confirmed').reduce((sum, row) => sum + row.paise, 0);
  return heading('donations', button(isAdmin() ? 'addDonation' : 'donateProgramme', 'donation-form', '', 'primary', 'addHome')) +
    `<div class="stats token-stats">${stat('donationTotal', formatRupees(total), 'mint')}</div><section class="panel">
      ${choices.length > 1 ? `<div class="filters">${select('donationFund', 'donationFund', filters.donationFund, choices, false, 'data-filter', 'donationAllFunds')}</div>` : ''}
      ${table(columns, rows, actions, 'noDonations')}</section>`;
}

function openDonation(_, id) {
  const admin = isAdmin();
  const events = data.events.filter(event => event.kind === 'event' && event.donations && (admin || event.published));
  openDialog(t(admin ? 'addDonation' : 'donateProgramme'), `<p class="modal-intro">${label(admin ? 'donationAdminHelp' : 'donationHelp')}</p>
    <form id="donation-form" class="form-grid">
      ${select('event_id', 'event', id, events.map(event => [event.id, event.title]), false, '', 'generalDonation')}
      ${input('amount', 'donationAmount', '', 'text', 'required inputmode="decimal" maxlength="10"')}
      ${admin ? select('home_id', 'household', '', homeChoices()) + input('donor', 'donor', '', 'text', 'maxlength="150"') : ''}
      ${input('reference', 'donationReference', '', 'text', 'maxlength="250"', true)}
      ${formButtons()}</form>`, { action: 'donation-form', id });
}

function messagesInbox() {
  const threads = data.threads || [];
  return heading('messagesInbox', isAdmin() ? '' : button('newMessage', 'message-new', '', 'primary', 'addHome')) +
    `<section class="panel">${threads.map(thread => `<button type="button" class="update-row" data-action="message-thread" data-id="${thread.id}">
      <span class="stat-icon mint">${icon('messagesInbox')}</span><span><strong>${esc(thread.subject)}</strong>
      <small>${isAdmin() ? esc(house(thread.home_id)?.number + ' · ' + house(thread.home_id)?.name) + ' · ' : ''}${esc(formatDate(thread.updated, true))}</small></span>
      <span class="chevron" aria-hidden="true">›</span></button>`).join('') || empty('noMessages', 'messagesInbox')}</section>`;
}

function openMessageForm() {
  openDialog(t('newMessage'), `<form id="message-form" class="form-grid">
    ${input('subject', 'messageSubject', '', 'text', 'required maxlength="150"', true)}
    ${textarea('message', 'messageBody', '', 'required')}${formButtons('sendMessage')}</form>`, { action: 'message-new' });
}

async function openMessageThread(_, id) {
  try {
    const { thread, replies } = await api('messages/' + id);
    openDialog(thread.subject, `<div class="message-thread">${replies.map(reply =>
      `<article class="message-reply ${reply.author === (isAdmin() ? 'admin' : 'home') ? 'own' : ''}">
        <header><strong>${label(reply.author === 'admin' ? 'admin' : 'household')}</strong> <small>${esc(formatDate(reply.sent, true))}</small></header>
        <p>${esc(reply.message)}</p></article>`).join('')}</div>
      <form id="message-form" class="form-grid">${textarea('message', 'messageBody', '', 'required')}${formButtons('sendMessage')}</form>`, { action: 'message-thread', id });
  } catch (error) { handleError(error); }
}

const tokenAllowance = event => event.limit * (event.limitMode === 'member' ? data.members.length : 1);
function applicationCard(event) {
  return `<article class="apply-card section-space"><span class="stat-icon gold">${icon('tokens')}</span><div><h2>${esc(event.title)}</h2><p>${label('deadline')} · ${esc(formatDate(event.deadline + '+05:30', true))}${event.food ? ' · ' + esc(event.food) : ''}</p>
    ${tokenAllowance(event) < 1 ? `<p>${label('registerMember')}</p>` : ''}</div>${tokenAllowance(event) > 0 ? button('apply', 'apply', 'data-id="' + event.id + '"', 'primary') : button('addMember', 'form', 'data-resource="members"')}</article>`;
}
const passCode = token => 'FT-' + String(token.id).padStart(5, '0');
const qrDownload = id => `<a class="btn secondary" href="${esc(assetUrl('tokens/' + id + '/qr', true))}" download>${label('downloadQr')}</a>`;
function tokens() {
  if (!isAdmin()) {
    const active = activeEvents();
    return heading('tokens') + active.map(applicationCard).join('') + (data.tokens.length ?
      `<div class="cards">${data.tokens.map(token => `<article class="panel pass-card"><span class="pill mint">${label(token.status)}</span><h2>${esc(eventFor(token.event_id)?.title || t('event'))}</h2><p>${passCode(token)} · ${esc(house(token.home_id)?.number)} · ${token.count} ${label('tokens')}</p><div class="heading-actions">${button('receipt', 'receipt', 'data-id="' + token.id + '"')}${qrDownload(token.id)}</div></article>`).join('')}</div>` :
      active.length ? '' : `<section class="panel">${empty('noTokens', 'tokens')}</section>`);
  }
  const history = filters.history === true;
  const passes = programmePasses(history);
  const matchingIds = new Set(passes.map(token => token.event_id));
  const events = data.events.filter(event => Boolean(event.ended) === history && (matchingIds.has(event.id) || (!history && event.tokens)));
  const selectedEvent = events.some(event => event.id === Number(filters.event)) ? filters.event : '';
  return heading('tokens', button('scanQr', 'scanner', '', 'primary') + button('release', 'release', '', 'secondary', 'newPost') + printExport()) +
    `<section class="panel section-space"><div class="toolbar"><div class="heading-actions">
      ${button('activePasses', 'token-view', `data-key="active" aria-pressed="${!history}"`, history ? 'secondary' : 'primary')}
      ${button('passHistory', 'token-view', `data-key="history" aria-pressed="${history}"`, history ? 'primary' : 'secondary')}
    </div></div><div class="filters">
    ${input('pass', 'searchPassNumber', filters.pass, 'search', 'data-filter')}
    ${select('event', 'event', selectedEvent, events.map(event => [event.id, event.title]), false, 'data-filter', 'allEvents')}
    ${select('home', 'household', filters.home, homeChoices(), false, 'data-filter', 'allHomes')}${select('status', 'status', filters.status, tokenStatuses(), false, 'data-filter', 'allStatuses')}</div></section>
    <div id="token-results">${tokenResults(passes, selectedEvent, history)}</div>`;
}

function tokenResults(passes, selectedEvent, history) {
  const search = filters.pass?.trim().toUpperCase();
  const rows = passes.filter(token => (!selectedEvent || token.event_id === Number(selectedEvent)) &&
    (!filters.home || token.home_id === Number(filters.home)) && (!filters.status || token.status === filters.status) &&
    (!search || (/^\d+$/.test(search) ? token.id === Number(search) : passCode(token).includes(search))))
    .sort((a, b) => a.id - b.id);
  const columns = [['passNumber', passCode], ['event', token => eventFor(token.event_id)?.title], ['number', token => house(token.home_id)?.number], ['houseName', token => house(token.home_id)?.name], ['tokenCount', 'count'], ['submittedAt', token => formatDate(token.submitted, true)], ['status', token => t(token.status)]];
  return `<div class="stats token-stats no-print">${stat('requests', rows.length, 'mint')}${stat('total', rows.reduce((sum, token) => sum + token.count, 0), 'gold')}</div>
    <section class="panel token-list">${table(columns, rows, history ? null : token => `<select aria-label="${label('status')}" data-status="${token.id}">${options(tokenStatuses(), token.status)}</select>`, 'noTokens')}</section>`;
}

function fields() {
  const columns = [['label', fieldLabel], ['labelMl', 'labelMl'], ['target', field => t(field.target === 'home' ? 'household' : 'member')], ['type', field => t(field.type)], ['options', field => field.options.join(', ')]];
  return heading('fields', button('addField', 'form', 'data-resource="fields"', 'primary', 'addHome')) +
    `<section class="panel section-space"><div class="panel-heading"><h2>${label('customFields')}</h2></div>${table(columns, data.fields, row => button('edit', 'form', 'data-resource="fields" data-id="' + row.id + '"', 'plain') + button('delete', 'remove', 'data-resource="fields" data-id="' + row.id + '"', 'plain danger-text'), 'noFields')}</section>
    <section class="panel"><div class="panel-heading"><h2>${label('builtInFields')}</h2></div><p class="field-visibility-note meta">${label('builtInFieldHelp')}</p>
    <div class="field-visibility">${Object.entries(builtInColumns).map(([target, fields]) => `<div><h3>${label(target === 'home' ? 'homes' : 'members')}</h3>
      ${fields.slice(2).map(([key]) => {
        const hidden = fieldHidden(target, key);
        const attrs = `data-key="${key}" data-resource="${target}"`;
        return `<div class="visibility-row"><span>${label(key)}</span><div class="heading-actions">${button(hidden ? 'restoreField' : 'hideField', 'field-visibility',
          `${attrs} data-hidden="${!hidden}" aria-label="${label(hidden ? 'restoreField' : 'hideField')} · ${label(key)}"`, 'plain')}${button('delete', 'delete-built-in', `${attrs} aria-label="${label('delete')} · ${label(key)}"`, 'plain danger-text')}</div></div>`;
      }).join('')}</div>`).join('')}</div></section>`;
}
function settings() {
  const profile = masjidProfile();
  const admin = isAdmin();
  return heading('settings') + (data.account.owner ? '' : `<section class="panel settings-panel section-space"><h2>${label('credentials')}</h2><form id="settings" class="form-grid">
    ${input('username', 'username', data.account.username, 'text', admin ? 'required minlength="2" maxlength="64" autocomplete="username"' : 'readonly autocomplete="username"')}
    ${input('currentPassword', 'currentPassword', '', 'password', 'required maxlength="128" autocomplete="current-password"')}
    ${input('password', 'newPassword', '', 'password', `${admin ? '' : 'required '}minlength="4" maxlength="128" autocomplete="new-password"`)}
    <p class="hint full">${label(admin ? 'optionalPassword' : 'familyUsernameLocked')}</p><div class="full"><button class="btn primary" type="submit">${label('save')}</button></div>
    </form></section>`) + (isAdmin() ? `<section class="panel settings-panel"><h2>${label('masjidProfile')}</h2><p class="meta section-space">${label('publicProfile')}</p>
    <form id="masjid-settings" class="form-grid">
    ${input('name', 'masjidName', profile.name, 'text', 'maxlength="150"')}
    ${input('nameMl', 'masjidNameMl', profile.nameMl, 'text', 'maxlength="150"')}
    ${input('registration', 'registration', profile.registration, 'text', 'maxlength="150"')}
    ${input('contact', 'masjidContact', profile.contact, 'text', 'maxlength="150"')}
    ${input('phone', 'phone', profile.phone, 'tel', 'maxlength="40"')}
    ${input('email', 'email', profile.email, 'email', 'maxlength="150"')}
    ${textarea('address', 'address', profile.address)}
    <div class="full"><button type="submit" class="btn primary">${label('save')}</button></div>
    </form></section>` : '');
}

function input(name, key, value = '', type = 'text', attrs = '', full = false) {
  return `<label class="control ${full ? 'full' : ''}"><span>${esc(colLabel(key))}</span><input type="${type}" name="${name}" value="${esc(value)}" ${attrs}></label>`;
}
function textarea(name, key, value = '', attrs = '') {
  return `<label class="control full"><span>${esc(colLabel(key))}</span><textarea name="${name}" maxlength="3000" ${attrs}>${esc(value)}</textarea></label>`;
}
const options = (choices, value) => choices.map(([key, text]) => `<option value="${esc(key)}" ${String(key) === String(value) ? 'selected' : ''}>${esc(text)}</option>`).join('');
function select(name, key, value, choices, required = false, attrs = '', placeholder = 'choose') {
  return `<label class="control"><span>${esc(colLabel(key))}</span><select name="${name}" ${required ? 'required' : ''} ${attrs}>${placeholder ? `<option value="">${label(placeholder)}</option>` : ''}${options(choices, value)}</select></label>`;
}
const checkbox = (name, key, value) => `<label class="check control"><input type="checkbox" name="${name}" ${value ? 'checked' : ''}><span>${esc(colLabel(key))}</span></label>`;
const choices = (...keys) => keys.map(key => [key, t(key)]);
const tokenStatuses = () => choices('pending', 'verified', 'redeemed');
const homeChoices = () => data.homes.map(home => [home.id, home.number + ' · ' + home.name]);
const formButtons = (save = 'save') => `<div class="modal-buttons full">${button('cancel', 'close')}<button type="submit" class="btn primary">${label(save)}</button></div>`;
function customControls(target, row) {
  return data.fields.filter(field => field.target === target).map(field => {
    const name = 'extra-' + field.id;
    const key = () => fieldLabel(field);
    const value = row.extra?.[field.id];
    if (field.type === 'checkbox') return checkbox(name, key, value);
    if (field.type === 'select') {
      const savedOptions = value && !field.options.includes(value) ? [...field.options, value] : field.options;
      return select(name, key, value, savedOptions.map(option => [option, option]));
    }
    return input(name, key, value, 'text', 'maxlength="500"');
  }).join('');
}
function openDialog(title, content, context) {
  qrScanner?.close();
  qrScanner = undefined;
  dialog.classList.toggle('scan-dialog', context?.action === 'scanner');
  dialog.classList.toggle('demo-dialog', context?.action === 'demo');
  dialog.classList.toggle('library-dialog', context?.action === 'library-preview');
  dialogContext = context;
  dialog.innerHTML = `<div class="modal-heading"><h2 id="dialog-title">${esc(title)}</h2><button type="button" class="close-button" data-action="close" aria-label="${label('close')}">×</button></div><div class="modal-content"><div class="modal-toast" role="status" aria-live="polite" hidden></div>${content}</div>`;
  if (!dialog.open) dialog.showModal();
}

function openDemo() {
  openDialog(t('watchDemo'), `<video class="app-demo-video" controls playsinline preload="metadata" poster="/demo-poster.jpg?v=animated" aria-label="${label('watchDemo')}">
    <source src="/demo.mp4?v=animated" type="video/mp4">
    <track kind="subtitles" srclang="en" label="English" src="/demo-en.vtt">
    <track kind="subtitles" srclang="ml" label="മലയാളം" src="/demo-ml.vtt" ${language === 'ml' ? 'default' : ''}>
    ${label('videoUnavailable')}
  </video>`, { action: 'demo' });
}

function showInstallHelp() {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  openDialog(t('installApp'), `<div class="install-steps">
    <div><h3>${label('installAndroid')}</h3><p>${label('installAndroidSteps')}</p></div>
    <div><h3>${label('installIos')}</h3><p>${label('installIosSteps')}</p></div>
    ${local || !window.isSecureContext ? `<p class="hint">${label('installLocal')}</p>` : ''}
    <div class="modal-buttons">${button('close', 'close')}</div>
  </div>`, { action: 'install' });
}

async function installApp() {
  if (!installPrompt) { showInstallHelp(); return; }
  const prompt = installPrompt;
  installPrompt = undefined;
  try {
    await prompt.prompt();
  } catch {
    showInstallHelp();
  }
}

function tokenControls(event = {}) {
  return input('deadline', 'deadline', event.deadline, 'datetime-local', 'data-required') +
    input('limit', 'limit', event.limit || 1, 'number', 'data-required min="1" max="500" step="1"') +
    select('limitMode', 'limitMode', event.limitMode || 'home', [['home', t('perHome')], ['member', t('perMember')]], true, '', null) +
    input('food', 'food', event.food, 'text', 'maxlength="150"');
}

function templateLink() {
  return `<a class="btn secondary" href="${assetUrl('homes/template')}" download>${label('importTemplate')}</a>`;
}

function openImport() {
  openDialog(t('importHomes'), `<p class="modal-intro">${label('importInstructions')}</p>
    <p class="modal-intro">${label('importCustomHelp')}</p>
    <form id="import-homes" class="form-grid">
      <div class="full">${templateLink()}</div>
      <label class="control full"><span>${label('importChoose')}</span><input name="workbook" type="file" accept=".csv,.xlsx" required></label>
      ${formButtons('importHomes')}
    </form>`, { action: 'import' });
}

function openRelease(id) {
  const upcoming = data.events.filter(event => event.kind === 'event' && Date.parse(eventDate(event)) > Date.now())
    .sort((a, b) => eventDate(a).localeCompare(eventDate(b)));
  const create = button('createTokenEvent', 'token-event', '', upcoming.length ? 'secondary' : 'primary', 'newPost');
  if (!upcoming.length) {
    openDialog(t('release'), `<p class="modal-intro">${label('noTokenEvents')}</p>${create}`, { action: 'release' });
    return;
  }
  const selected = upcoming.find(event => event.id === (id || Number(filters.event))) || (upcoming.length === 1 ? upcoming[0] : null);
  const eventSelect = select('event_id', 'event', selected?.id, upcoming.map(event =>
    [event.id, event.title + ' · ' + formatDate(eventDate(event), true)]), true);
  const settings = selected ? `<div class="form-grid full">${tokenControls(selected)}
    ${!selected.published ? `<div class="full">${checkbox('publish', 'published', false)}</div>` : ''}</div>` : '';
  openDialog(t('release'), `<p class="modal-intro">${label('selectTokenEvent')}</p><form id="release" class="form-grid">
    <div class="full">${eventSelect}</div>${settings}${selected ? formButtons('release') : ''}<div class="full">${create}</div>
    </form>`, { action: 'release', id: selected?.id });
  dialog.querySelectorAll('#release [data-required]').forEach(control => { control.required = true; });
  const publish = dialog.querySelector('#release [name="publish"]');
  if (publish) publish.required = true;
}

function openForm(resource, id, createWithTokens = false) {
  if (resource === 'members' && !data.homes.length) { openForm('homes'); return; }
  const row = data[resource].find(item => item.id === id) || {};
  let content;
  if (resource === 'homes') {
    content = (isAdmin() ? input('number', 'number', row.number, 'text', 'required maxlength="64"') : '') +
      input('name', 'houseName', row.name, 'text', 'required maxlength="150"') +
      optionalFields('home', [
        ['ward', input('ward', 'ward', row.ward, 'text', 'maxlength="150"')], ['contact', input('contact', 'contact', row.contact, 'text', 'maxlength="150"')],
        ['phone', input('phone', 'phone', row.phone, 'tel', 'maxlength="40"')], ['address', textarea('address', 'address', row.address)]
      ]) +
      (isAdmin() ? optionalFields('home', [['finance', input('finance', 'finance', row.finance, 'text', 'maxlength="150"')],
        ['zakat', input('zakat', 'zakat', row.zakat, 'text', 'maxlength="150"')]]) +
        input('password', id ? 'newPassword' : 'password', '', 'password', `${id ? '' : 'required'} minlength="4" maxlength="128" autocomplete="new-password"`) + (id ? `<p class="hint full">${label('optionalPassword')}</p>` : '') : '') +
      customControls('home', row);
  } else if (resource === 'members') {
    content = (isAdmin() ? page === 'household' && !id ? `<input type="hidden" name="home_id" value="${selectedHomeId}">` :
      select('home_id', 'household', row.home_id ?? (data.homes.length === 1 ? data.homes[0].id : ''), homeChoices(), true) : '') +
      input('name', 'name', row.name, 'text', 'required maxlength="150"') +
      optionalFields('member', [
        ['age', input('age', 'age', row.age, 'number', 'min="0" max="125" step="1"')],
        ['gender', select('gender', 'gender', row.gender, choices('male', 'female', 'other'))],
        ['relation', input('relation', 'relation', row.relation, 'text', 'maxlength="150"')],
        ['phone', input('phone', 'phone', row.phone, 'tel', 'maxlength="40"')],
        ['blood', select('blood', 'blood', row.blood, ['A+', 'A−', 'B+', 'B−', 'AB+', 'AB−', 'O+', 'O−'].map(value => [value, value]))],
        ['occupation', input('occupation', 'occupation', row.occupation, 'text', 'maxlength="150"')],
        ['marital', select('marital', 'marital', row.marital, choices(...maritalStatuses))],
        ['study', select('study', 'study', row.study, choices(...studyLevels))]
      ]) + customControls('member', row);
  } else if (resource === 'fields') {
    content = input('label', 'label', row.label, 'text', 'required maxlength="150"') + input('labelMl', 'labelMl', row.labelMl, 'text', 'maxlength="150"') +
      select('target', 'target', row.target || 'home', [['home', t('household')], ['member', t('member')]], true, id ? 'disabled' : '', null) +
      select('type', 'type', row.type || 'text', choices('text', 'checkbox', 'select'), true, id ? 'disabled' : '', null) +
      `<div class="full" data-section="options">${textarea('options', 'options', row.options?.join('\n'))}</div>`;
  } else {
    content = select('kind', 'kind', row.kind || 'event', choices('event', 'notice'), true, '', null) +
      input('title', 'title', row.title, 'text', 'required maxlength="150"') +
      `<div class="form-grid full" data-section="event">${input('date', 'date', row.date, 'date', 'data-required')}${input('time', 'eventTime', row.time, 'time', 'data-required')}${input('endsAt', 'programmeEnd', row.endsAt, 'datetime-local', 'aria-describedby="programme-end-help"', true)}<p class="hint full" id="programme-end-help">${label('programmeEndHelp')}</p>${input('venue', 'venue', row.venue, 'text', 'maxlength="150"', true)}</div>` +
      textarea('description', 'description', row.description) +
      `<label class="control full"><span>${label('poster')}</span><input name="poster" type="file" accept="image/jpeg,image/png,image/webp,image/gif"></label>` +
      (row.hasPoster ? checkbox('removePoster', 'removePoster', false) : '') + checkbox('published', 'published', row.published ?? true) +
      `<div class="full" data-section="release">${checkbox('tokens', 'release', row.tokens ?? createWithTokens)}</div>
      <div class="full" data-section="donations">${checkbox('donations', 'donationsEnabled', row.donations)}</div>
      <div class="form-grid full" data-section="token">${tokenControls(row)}</div>`;
  }
  const newLabel = { homes: 'addHome', members: 'addMember', events: 'newPost', fields: 'addField' };
  const title = createWithTokens ? 'createTokenEvent' : id ? 'edit' : newLabel[resource];
  openDialog(t(title), `<form id="record" class="form-grid">${content}${formButtons()}</form>`, { action: createWithTokens ? 'token-event' : 'form', resource, id });
  conditionalControls(dialog.querySelector('form'));
}

function optionalFields(target, fields) {
  return fields.filter(([key]) => !fieldHidden(target, key)).map(([, markup]) => markup).join('');
}

function conditionalControls(form) {
  const show = (name, visible) => {
    const section = form.querySelector(`[data-section="${name}"]`);
    if (!section) return;
    section.hidden = !visible;
    section.querySelectorAll('[data-required]').forEach(field => { field.required = visible; });
  };
  if (form.elements.kind) {
    const event = form.elements.kind.value === 'event';
    show('event', event);
    show('release', event);
    show('donations', event);
    show('token', event && form.elements.tokens.checked);
  }
  if (form.elements.options) {
    const visible = form.elements.type.value === 'select';
    show('options', visible);
    form.elements.options.required = visible;
  }
}

function openPost(id) {
  const event = eventFor(id);
  if (!event) return;
  openDialog(event.title, `<p class="meta">${event.kind === 'event' ? esc(formatDate(eventDate(event), true)) + (event.venue ? ' · ' + esc(event.venue) : '') : label('notice')}</p>
    ${event.hasPoster ? `<img class="poster full-poster" src="${assetUrl('events/' + event.id + '/poster')}" alt="${label('poster')}"><a class="btn secondary" href="${esc(assetUrl('events/' + event.id + '/poster', true))}" download>${label('download')}</a>` : ''}
    <p class="post-description">${esc(event.description)}</p>${!isAdmin() && event.donations ? button('donateProgramme', 'donation-form', 'data-id="' + id + '"') : ''}
    ${!isAdmin() && activeEvents().some(item => item.id === id) ? applicationCard(event) : ''}`, { action: 'post', id });
}
function openApply(id) {
  const event = eventFor(id);
  if (!event) return;
  const count = tokenAllowance(event);
  openDialog(t('apply'), `<p class="modal-intro"><strong>${esc(event.title)}</strong><br>${label('tokenCount')} · ${count}</p>
    <form class="form-grid" id="apply">${formButtons('submit')}</form>`, { action: 'apply', id });
}
function openReceipt(id) {
  const token = data.tokens.find(item => item.id === id);
  if (!token) return;
  openDialog(t('receipt'), `<div class="receipt"><div class="receipt-icon">${icon('tokens')}</div><h3>${esc(eventFor(token.event_id)?.title || t('event'))}</h3><p class="receipt-code">${passCode(token)}</p>${descriptionList([['number', 'number'], ['tokenCount', 'count'], ['status', 'status'], ['submittedAt', 'submitted']], { number: house(token.home_id)?.number, count: token.count, status: t(token.status), submitted: formatDate(token.submitted, true) })}
    <img class="food-qr" src="${assetUrl('tokens/' + token.id + '/qr')}" alt="${label('foodQr')}" width="192" height="192"></div>
    <div class="modal-buttons">${button('close', 'close')}${qrDownload(token.id)}${button('print', 'print', '', 'primary')}</div>`, { action: 'receipt', id });
}

function openScanner(_, eventId, autoStart = false) {
  const eventIds = new Set(programmePasses(false).map(token => token.event_id));
  const choices = data.events.filter(event => !event.ended && (eventIds.has(event.id) || (event.tokens && event.published)))
    .map(event => [event.id, event.title]);
  const preferred = eventId || filters.event;
  const selected = choices.some(([id]) => id === Number(preferred)) ? preferred : choices.length === 1 ? choices[0][0] : '';
  openDialog(t('scanQr'), choices.length ? `<p class="modal-intro">${label('scanHelp')}</p>
    <div class="scanner-controls">
      ${select('scan-event', 'event', selected, choices, true)}
      <div class="scanner-viewfinder"><video class="scanner-video" autoplay muted playsinline hidden></video>
        <div class="scanner-guide" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
        <p class="scanner-caption">${label('scanAlign')}</p>
      </div>
      <output id="scan-result" class="scan-result" aria-live="polite" hidden></output>
      <div class="scanner-actions">${button('startCamera', 'scan-camera', '', 'primary')}
        <label class="btn secondary scan-file"><span>${label('scanPhoto')}</span><input type="file" aria-label="${label('scanPhoto')}" name="scan-photo" accept="image/*" capture="environment"></label>
        <label class="btn secondary scan-file"><span>${label('scanImage')}</span><input type="file" aria-label="${label('scanImage')}" name="scan-image" accept="image/*"></label>
      </div>
    </div>` : `<p class="modal-intro">${label('scanNoPasses')}</p>`, { action: 'scanner', id: selected });
  if (!choices.length) return;
  const eventControl = dialog.querySelector('[name="scan-event"]');
  const viewfinder = dialog.querySelector('.scanner-viewfinder');
  const cameraButton = dialog.querySelector('[data-action="scan-camera"]');
  const output = dialog.querySelector('#scan-result');
  let submitting = false;
  const show = (key, error = true, scanned) => {
    if (key.startsWith('scanCamera') || key === 'scanHttps') {
      cameraButton.hidden = false;
      viewfinder.classList.remove('camera-ready');
    }
    output.hidden = false;
    output.classList.toggle('error', error);
    output.textContent = t(key) + (scanned ? ' · ' + scanned.number + ' · ' + scanned.name + ' · ' + t('tokenCount') + ' ' + scanned.count : '');
  };
  const scanner = createQrScanner(dialog.querySelector('video'), async code => {
    if (submitting) return false;
    if (!eventControl.value) { show('scanChooseEvent'); return false; }
    submitting = true;
    eventControl.disabled = true;
    try {
      const { scanned, ...next } = await api('tokens/scan', 'POST', { code, event_id: eventControl.value });
      data = next;
      render();
      if (dialog.open && output.isConnected) {
        show(scanned.alreadyRedeemed ? 'scanAlreadyRedeemed' : 'scanRedeemed', scanned.alreadyRedeemed, scanned);
      }
    } catch (error) {
      if (error.message === 'signInFirst') handleError(error);
      else if (dialog.open && output.isConnected) show(messages[error.message] ? error.message : 'serverError');
    } finally {
      submitting = false;
      eventControl.disabled = false;
    }
    return true;
  }, show);
  qrScanner = scanner;
  const startCamera = async () => {
    if (!eventControl.value) { show('scanChooseEvent'); return; }
    if (cameraButton.disabled || cameraButton.hidden) return;
    cameraButton.disabled = true;
    show('scanCameraStarting', false);
    if (await scanner.start() && qrScanner === scanner && dialog.open) {
      cameraButton.hidden = true;
      viewfinder.classList.add('camera-ready');
      output.hidden = true;
    }
    cameraButton.disabled = false;
  };
  eventControl.addEventListener('change', () => {
    dialogContext.id = eventControl.value;
    output.hidden = true;
    scanner.reset();
    if (eventControl.value) startCamera();
  });
  cameraButton.addEventListener('click', startCamera);
  dialog.querySelectorAll('.scan-file input').forEach(imageControl => {
    imageControl.addEventListener('change', async () => {
      const file = imageControl.files[0];
      if (!file) return;
      if (!eventControl.value) show('scanChooseEvent');
      else {
        imageControl.disabled = true;
        await scanner.scanFile(file);
        imageControl.disabled = false;
      }
      imageControl.value = '';
    });
  });
  if (autoStart && selected) startCamera();
}

dialog.addEventListener('close', () => {
  if (dialog.open) return;
  qrScanner?.close();
  qrScanner = undefined;
  dialog.querySelector('.app-demo-video')?.pause();
});
function openRemove(resource, id) {
  const warning = { homes: 'confirmHome', events: 'confirmEvent', fields: 'confirmField' }[resource];
  openDialog(t('confirmDelete'), `<form id="remove">${warning ? `<p class="modal-intro">${label(warning)}</p>` : ''}<div class="modal-buttons">${button('cancel', 'close')}<button type="submit" class="btn danger">${label('delete')}</button></div></form>`, { action: 'remove', resource, id });
}

function openBuiltInRemoval(resource, field) {
  openDialog(t('confirmDelete'), `<form id="remove-built-in"><p class="modal-intro"><strong>${label(field)}</strong></p>
    <p class="modal-intro">${label('confirmBuiltInField')}</p>${formButtons('delete')}</form>`,
    { action: 'delete-built-in', resource, id: field });
}

function exportTable() {
  if (!currentTable) return;
  const { columns, rows } = currentTable;
  const csvCell = value => {
    const text = String(value ?? '');
    return '"' + (/^[\s\uFEFF]*[=+\-@\t\r\n]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
  };
  const csv = '\uFEFF' + [columns.map(([key]) => colLabel(key)), ...rows.map(row => columns.map(([, key]) => colValue(row, key)))].map(row => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = page === 'tokens' ? (filters.history ? 'food-pass-history.csv' : 'food-tokens.csv') : page === 'household' ? 'household-members.csv' : 'family-directory-homes.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify('exported');
}

const dialogActions = {
  form: openForm,
  install: showInstallHelp,
  import: openImport,
  demo: openDemo,
  'donation-form': openDonation,
  'message-new': openMessageForm,
  'message-thread': openMessageThread,
  'library-preview': openLibraryPreview,
  'library-form': openLibraryForm,
  'library-delete': openLibraryDelete,
  scanner: (resource, id) => openScanner(resource, id),
  'owner-add': () => openOrganizationForm(),
  'owner-edit': (_, id) => openOrganizationForm(id),
  'owner-profile': (_, id) => openMasjidManagement('owner-profile', id),
  'owner-delete': (_, id) => openMasjidManagement('owner-delete', id),
  'delete-built-in': openBuiltInRemoval,
  release: (_, id) => openRelease(id),
  'token-event': () => openForm('events', undefined, true),
  post: (_, id) => openPost(id),
  apply: (_, id) => openApply(id),
  receipt: (_, id) => openReceipt(id),
  remove: openRemove
};
document.addEventListener('click', async event => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const { action, key, resource } = target.dataset;
  const id = action === 'delete-built-in' ? key : target.dataset.org || Number(target.dataset.id) || undefined;
  if (action === 'scanner') { openScanner(resource, id, true); return; }
  if (action === 'install') { await installApp(); return; }
  if (dialogActions[action]) { dialogActions[action](resource, id); return; }
  if (action === 'language') {
    const login = document.querySelector('#login');
    const draft = login ? new FormData(login) : null;
    language = key;
    localStorage.setItem('mahallu-language', key);
    render();
    if (draft) {
      const next = document.querySelector('#login');
      for (const [name, value] of draft) next.elements.namedItem(name).value = value;
    }
    if (dialog.open && dialogContext) dialogActions[dialogContext.action](dialogContext.resource, dialogContext.id);
    if (toast.classList.contains('show')) toast.textContent = notification(toast.dataset.key, toast.dataset.value, toast.dataset.row);
  } else if (action === 'role') {
    role = key;
    render();
  } else if (action === 'password') {
    const field = target.previousElementSibling;
    field.type = field.type === 'password' ? 'text' : 'password';
    const text = t(field.type === 'password' ? 'showPassword' : 'hidePassword');
    target.setAttribute('aria-label', text);
    target.title = text;
  } else if (action === 'nav') {
    page = key;
    filters = {};
    menuOpen = false;
    render();
    window.scrollTo(0, 0);
  } else if (action === 'menu') {
    menuOpen = !menuOpen;
    render();
  } else if (action === 'open-house' || action === 'back-directory') {
    if (action === 'open-house') selectedHomeId = id;
    page = action === 'open-house' ? 'household' : 'directory';
    render();
    window.scrollTo(0, 0);
    const title = app.querySelector('main h1');
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  } else if (action === 'appearance-section') {
    appearanceSection = key;
    app.querySelectorAll('[data-appearance-panel]').forEach(panel => { panel.hidden = panel.dataset.appearancePanel !== key; });
    app.querySelectorAll('[data-action="appearance-section"]').forEach(control => {
      control.setAttribute('aria-pressed', String(control.dataset.key === key));
    });
  } else if (action === 'programme-reminders') {
    await updatePhoneReminders(target);
  } else if (action === 'library-filter') {
    libraryFilter = key;
    render();
  } else if (action === 'owner-nav') {
    ownerPage = key;
    menuOpen = false;
    render();
    window.scrollTo(0, 0);
  } else if (action === 'owner-access') {
    target.disabled = true;
    const granted = target.dataset.granted === 'true';
    try {
      data = await api('owner/access', 'PUT', { masjid: target.dataset.org, granted });
      render();
      notify(granted ? 'accessGranted' : 'accessRevoked');
    } catch (error) { handleError(error); }
    finally { target.disabled = false; }
  } else if (action === 'owner-open' || action === 'owner-exit') {
    target.disabled = true;
    try {
      data = await api(action === 'owner-open' ? 'owner/open' : 'owner/exit', 'POST', { masjid: target.dataset.org });
      page = 'dashboard';
      ownerPage = 'ownerMasjids';
      filters = {};
      menuOpen = false;
      render();
      window.scrollTo(0, 0);
    } catch (error) { handleError(error); }
    finally { target.disabled = false; }
  } else if (action === 'token-view') {
    filters = { history: key === 'history' };
    render();
  } else if (action === 'field-visibility') {
    target.disabled = true;
    const hidden = target.dataset.hidden === 'true';
    try {
      data = await api('fields/built-in', 'PUT', { target: resource, field: key, hidden });
      render();
      notify(hidden ? 'fieldHidden' : 'fieldRestored');
    } catch (error) { handleError(error); }
    finally { target.disabled = false; }
  } else if (action === 'close') dialog.close();
  else if (action === 'export') exportTable();
  else if (action === 'print') window.print();
  else if (action === 'logout') {
    try {
      const subscribed = reminderAccount() && pushAvailable() ? await navigator.serviceWorker.getRegistration()
        .then(registration => registration?.pushManager.getSubscription()).catch(() => null) : null;
      await api('logout', 'POST', subscribed ? { endpoint: subscribed.endpoint } : {});
      if (subscribed) {
        localStorage.removeItem('mahallu-reminder-account');
        await subscribed.unsubscribe().catch(() => {});
      }
      role = data.account.role === 'home' ? 'home' : 'admin';
      data = null;
      menuOpen = false;
      render();
    } catch (error) { handleError(error); }
  }
});

document.addEventListener('input', event => {
  if (event.target.matches('[data-caption-search]')) {
    const query = event.target.value.trim().toLocaleLowerCase();
    app.querySelectorAll('[data-caption]').forEach(row => {
      const values = [...row.querySelectorAll('textarea')].flatMap(field => [field.value, field.placeholder]);
      row.hidden = ![row.dataset.caption, ...values].join(' ').toLocaleLowerCase().includes(query);
    });
    app.querySelectorAll('[data-caption-group]').forEach(group => {
      group.hidden = query !== '' && !group.querySelector('[data-caption]:not([hidden])');
      if (query && !group.hidden) group.open = true;
    });
    return;
  }
  if (event.target.type !== 'search' || !event.target.matches('[data-filter]')) return;
  filters[event.target.name] = event.target.value;
  const resultId = page === 'tokens' ? '#token-results' : '#table-result';
  const parsed = document.createElement('template');
  parsed.innerHTML = page === 'tokens' ? tokens() : directory();
  document.querySelector(resultId).replaceChildren(...parsed.content.querySelector(resultId).childNodes);
});
document.addEventListener('change', async event => {
  const control = event.target;
  if (control.form?.id === 'release' && control.name === 'event_id') {
    openRelease(Number(control.value));
    dialog.querySelector('#release [name="event_id"]').focus();
  } else if (control.matches('select[data-filter]')) {
    filters[control.name] = control.value;
    render();
  } else if (control.matches('[data-donation-status]')) {
    control.disabled = true;
    try {
      data = await api('donations/' + control.dataset.donationStatus, 'PUT', { status: control.value });
      notify('saved');
    } catch (error) { handleError(error); }
    render();
  } else if (control.matches('[data-status]')) {
    control.disabled = true;
    try {
      data = await api('tokens/' + control.dataset.status, 'PUT', { status: control.value });
      notify('saved');
    } catch (error) { handleError(error); }
    render();
  } else if (control.form?.id === 'record') {
    conditionalControls(control.form);
  }
});

function fileDataUrl(file, error) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(error));
    reader.readAsDataURL(file);
  });
}

function checkAppearanceFile(file) {
  if (file.size > 2_000_000) throw new Error('brandingImageSize');
  if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw new Error('imageType');
}

async function brandingData(form) {
  const fields = form.elements;
  const body = {};
  for (const name of ['name', 'primary', 'background', 'accent']) {
    const control = fields.namedItem(name);
    if (control) body[name] = control.value;
  }
  const logo = fields.namedItem('logo')?.files[0];
  const hero = fields.namedItem('hero')?.files[0];
  if (fields.namedItem('logo')) body.removeLogo = !logo && fields.namedItem('removeLogo')?.checked === true;
  if (fields.namedItem('hero')) body.removeHero = !hero && fields.namedItem('removeHero')?.checked === true;
  if (hero) {
    checkAppearanceFile(hero);
    body.hero = await fileDataUrl(hero, 'imageType');
  }
  if (logo) {
    checkAppearanceFile(logo);
    const source = URL.createObjectURL(logo);
    try {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      for (const [key, size] of [['logo', 512], ['logoSmall', 192]]) {
        canvas.width = canvas.height = size;
        const scale = size / Math.max(image.naturalWidth, image.naturalHeight);
        const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
        context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
        body[key] = canvas.toDataURL('image/png');
      }
    } catch { throw new Error('imageType'); }
    finally { URL.revokeObjectURL(source); }
  }
  return body;
}

async function formData(form, resource) {
  const body = {};
  for (const control of form.elements) {
    if (!control.name) continue;
    if (control.name.startsWith('extra-')) {
      (body.extra ||= {})[control.name.slice(6)] = control.type === 'checkbox' ? control.checked : control.value;
    } else if (control.type !== 'file') {
      body[control.name] = control.type === 'checkbox' ? control.checked : control.value;
    }
  }
  if (resource === 'fields') body.options = body.options.split(/\r?\n/);
  const file = form.elements.poster?.files[0];
  if (file) {
    if (file.size > 4_000_000) throw new Error('imageSize');
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw new Error('imageType');
    body.poster = await fileDataUrl(file, 'imageType');
  }
  return body;
}

document.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  const submit = event.submitter || form.querySelector('[type="submit"]');
  if (submit.disabled) return;
  submit.disabled = true;
  const context = dialogContext;
  try {
    if (form.id === 'login') {
      submit.textContent = t('signingIn');
      data = await api('login', 'POST', { ...Object.fromEntries(new FormData(form)), role });
      page = 'dashboard';
      ownerPage = 'dashboard';
      filters = {};
      libraryFilter = '';
    } else if (form.id === 'owner-masjid') {
      const body = Object.fromEntries(new FormData(form));
      data = await api('owner/masjids', context.id ? 'PUT' : 'POST', { ...body, masjid: context.id });
      dialog.close();
      notify('saved');
    } else if (form.id === 'masjid-owner-edit' || form.id === 'masjid-owner-delete') {
      const deleting = form.id === 'masjid-owner-delete';
      data = await api(deleting ? 'owner/masjids' : 'owner/masjid-profile', deleting ? 'DELETE' : 'PUT',
        { ...Object.fromEntries(new FormData(form)), masjid: context.id });
      dialog.close();
      notify(deleting ? 'deleted' : 'saved');
    } else if (form.id === 'owner-account') {
      data = await api('owner/account', 'PUT', Object.fromEntries(new FormData(form)));
      notify('saved');
    } else if (form.id === 'donation-form') {
      data = await api('donations', 'POST', Object.fromEntries(new FormData(form)));
      page = 'donations';
      dialog.close();
      notify('saved');
    } else if (form.id === 'message-form') {
      data = await api('messages' + (context.id ? '/' + context.id : ''), 'POST', Object.fromEntries(new FormData(form)));
      if (context.id) await openMessageThread(null, context.id);
      else dialog.close();
      notify('messageSent');
    } else if (form.id === 'library-form') {
      const body = Object.fromEntries(new FormData(form));
      const file = body.pdf;
      delete body.pdf;
      if (file?.size) {
        if (file.size > 30_000_000) throw new Error('librarySize');
        if (!/\.pdf$/i.test(file.name)) throw new Error('libraryInvalidPdf');
        submit.textContent = t('libraryUploading');
        body.pdf = (await fileDataUrl(file, 'libraryInvalidPdf')).split(',')[1];
      }
      data = await api('owner/library' + (context.id ? '/' + context.id : ''), context.id ? 'PUT' : 'POST', body);
      libraryFilter = body.category;
      dialog.close();
      notify('saved');
    } else if (form.id === 'library-delete') {
      data = await api('owner/library/' + context.id, 'DELETE');
      dialog.close();
      notify('deleted');
    } else if (form.dataset.appearanceForm) {
      const captions = form.dataset.appearanceForm === 'captions';
      const body = captions ? { partial: true, captions: Object.fromEntries([...form.querySelectorAll('[data-caption]')].map(row =>
        [row.dataset.caption, [...row.querySelectorAll('textarea')].map(field => field.value)])) } : await brandingData(form);
      data = await api(captions ? 'owner/captions' : 'owner/appearance', 'PUT', body);
      if (captions) openCaptionGroup = form.dataset.group;
      appearance = data.appearance;
      notify('saved');
    } else if (form.id === 'settings') {
      data = await api('account', 'PUT', Object.fromEntries(new FormData(form)));
      notify('saved');
    } else if (form.id === 'masjid-settings') {
      data = await api('masjid', 'PUT', Object.fromEntries(new FormData(form)));
      notify('saved');
    } else if (form.id === 'import-homes') {
      const file = form.elements.workbook.files[0];
      const format = file?.name.toLowerCase().split('.').pop();
      if (!['csv', 'xlsx'].includes(format)) throw new Error('importFile');
      if (file.size > 2_000_000) throw new Error('importSize');
      submit.textContent = t('importBusy');
      const content = (await fileDataUrl(file, 'importFile')).split(',')[1];
      const { imported, ...state } = await api('homes/import', 'POST', { format, content });
      data = state;
      page = 'directory';
      filters = {};
      dialog.close();
      notify('importDone', false, imported);
    } else if (form.id === 'record') {
      const body = await formData(form, context.resource);
      data = await api(context.resource + (context.id ? '/' + context.id : ''), context.id ? 'PUT' : 'POST', body);
      if (context.resource === 'homes' && !context.id) {
        page = 'directory';
        filters = {};
      }
      dialog.close();
      notify(context.action === 'token-event' && body.kind === 'event' && body.tokens && body.published ? 'tokensReleased' : 'saved');
    } else if (form.id === 'release') {
      const body = Object.fromEntries(new FormData(form));
      body.publish = form.elements.publish?.checked === true;
      data = await api('events/' + context.id + '/release', 'PUT', body);
      if (filters.event && Number(filters.event) !== context.id) delete filters.event;
      dialog.close();
      notify('tokensReleased');
    } else if (form.id === 'remove') {
      data = await api(context.resource + '/' + context.id, 'DELETE');
      dialog.close();
      notify('deleted');
    } else if (form.id === 'remove-built-in') {
      data = await api('fields/built-in', 'PUT', { target: context.resource, field: context.id, hidden: true, erase: true });
      dialog.close();
      notify('deleted');
    } else if (form.id === 'apply') {
      data = await api('tokens', 'POST', { event_id: context.id });
      openReceipt(data.tokens.find(token => token.event_id === context.id).id);
      notify('applied');
    }
    render();
    if (form.id === 'login') openReminderDestination();
  } catch (error) {
    handleError(error);
  } finally {
    submit.disabled = false;
    if (form.id === 'login' && form.isConnected) submit.textContent = t('signIn');
    if (form.id === 'import-homes' && form.isConnected) submit.textContent = t('importHomes');
    if (form.id === 'library-form' && form.isConnected) submit.textContent = t(context.id ? 'save' : 'libraryUpload');
  }
});

async function refresh() {
  if (!data || document.hidden || dialog.open || page === 'settings' || (isOwner() && ownerPage === 'appearance') || refreshInProgress) return;
  const focused = document.activeElement;
  const search = focused?.matches('input[type="search"][data-filter]') ? focused : null;
  if (!search && focused?.matches('input, select, textarea')) return;
  refreshInProgress = true;
  const snapshot = data;
  try {
    const next = await api('state');
    if (!dialog.open && snapshot === data && JSON.stringify(next) !== JSON.stringify(data)) {
      const restoreSearch = search && document.activeElement === search;
      data = next;
      render();
      if (restoreSearch) {
        const replacement = app.querySelector('input[type="search"][data-filter]');
        replacement?.focus({ preventScroll: true });
        replacement?.setSelectionRange(search.selectionStart, search.selectionEnd);
      }
    }
  } catch (error) {
    if (snapshot === data && error.message === 'signInFirst') handleError(error);
  } finally { refreshInProgress = false; }
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
});
window.addEventListener('appinstalled', () => {
  installed = true;
  installPrompt = undefined;
  if (dialog.open && dialogContext?.action === 'install') dialog.close();
  app.querySelectorAll('[data-action="install"]').forEach(control => control.remove());
  notify('installed');
});
if (window.isSecureContext && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(error => console.warn('Mahallu service worker could not register.', error));
}

render();
Promise.allSettled([api('state'), api('appearance')]).then(([session, theme]) => {
  if (theme.status === 'fulfilled') appearance = theme.value;
  if (session.status === 'rejected') throw session.reason;
  data = session.value;
  role = data.account.role === 'home' ? 'home' : 'admin';
}).catch(error => {
  data = null;
  if (error.message !== 'signInFirst') handleError(error);
}).finally(() => { render(); openReminderDestination(); });
setInterval(refresh, 3000);
document.addEventListener('visibilitychange', refresh);
