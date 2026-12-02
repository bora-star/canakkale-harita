/* Çanakkale Rehberi — map app (Leaflet + Supabase) */
const SUPA_URL = 'https://eeelyejmyrjjiusequoh.supabase.co';
const SUPA_KEY = 'sb_publishable_Gyju9UIA2V43b2MQQVznnA_11nve7WS';
const ADMIN_ID = '70b814f7-216b-4344-8c1f-79ed84456c08';
const TABLE = 'cnk_places';

const CATS = {
  'yeme-icme': { ad: 'Yeme-İçme', renk: 'var(--c-yeme)', hex: '#ff8a3d', e: '🍽️' },
  'gezi':      { ad: 'Gezi',      renk: 'var(--c-gezi)', hex: '#2fd573', e: '🌿' },
  'kultur':    { ad: 'Kültür',    renk: 'var(--c-kultur)', hex: '#b16dff', e: '🏛️' },
  'muze':      { ad: 'Müze',      renk: 'var(--c-muze)', hex: '#3da5ff', e: '🖼️' },
  'konaklama': { ad: 'Konaklama', renk: 'var(--c-konak)', hex: '#ff5c8a', e: '🛏️' },
};
const REGION_ORDER = ['Çanakkale Merkez', 'Gelibolu Yarımadası', 'Bozcaada', 'Gökçeada', 'Güney / Kaz Dağları', 'Kuzey İlçeler (Lapseki, Biga, Çan, Yenice)'];

const sb = supabase.createClient(SUPA_URL, SUPA_KEY);
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);

const state = {
  places: [], cats: new Set(), region: '', q: '', mine: false,
  mode: localStorage.getItem('cnk_mode') || 'off',
  home: JSON.parse(localStorage.getItem('cnk_home') || 'null'),
  me: null, admin: false, selected: null, pickCb: null, editMarker: null,
};

/* ---------- Map ---------- */
const map = L.map('map', { zoomControl: false, attributionControl: true }).setView([40.0, 26.3], 9);
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, className: 'dark-tiles',
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
const cluster = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 40, spiderfyOnMaxZoom: true });
map.addLayer(cluster);
let originMarker = null;

function pinIcon(p) {
  const c = CATS[p.kategori] || CATS.gezi;
  const cls = ['pin', p.kaynak_tipi === 'instagram' ? 'mine' : '', p.durum === 'taslak' ? 'draft' : ''].join(' ');
  return L.divIcon({ className: '', html: `<div class="${cls}" style="background:${c.hex}"><span>${c.e}</span></div>`, iconSize: [28, 28], iconAnchor: [14, 28] });
}

/* ---------- Distance ---------- */
function km(a, b) {
  const R = 6371, t = Math.PI / 180;
  const dLat = (b.lat - a.lat) * t, dLng = (b.lng - a.lng) * t;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function fmtKm(d) {
  if (d == null) return '';
  if (d < 1) return Math.round(d * 1000) + ' m';
  return (d < 10 ? d.toFixed(1) : Math.round(d).toString()).replace('.', ',') + ' km';
}
function origin() {
  if (state.mode === 'home' && state.home) return state.home;
  if (state.mode === 'me' && state.me) return state.me;
  return null;
}

/* ---------- Data ---------- */
async function load() {
  const { data, error } = await sb.from(TABLE).select('*').order('ad');
  if (error) { $('#count').textContent = 'Veri yüklenemedi: ' + error.message; return; }
  state.places = data;
  buildFilters();
  render();
  const id = new URLSearchParams(location.hash.slice(1)).get('p');
  const target = id && state.places.find((x) => x.id === id);
  if (target) openCard(target, true);
  else if (!load.done && state.places.length) map.fitBounds(L.latLngBounds(state.places.map((p) => [p.lat, p.lng])).pad(0.05));
  load.done = true;
}

function buildFilters() {
  const counts = {};
  state.places.forEach((p) => { counts[p.kategori] = (counts[p.kategori] || 0) + 1; });
  $('#cats').innerHTML = `<button class="chip ${state.cats.size ? '' : 'on'}" data-c="">Tümü <span class="n">${state.places.length}</span></button>` +
    Object.entries(CATS).filter(([k]) => counts[k]).map(([k, c]) =>
      `<button class="chip ${state.cats.has(k) ? 'on' : ''}" data-c="${k}"><span class="dot" style="background:${c.hex}"></span>${c.ad} <span class="n">${counts[k]}</span></button>`).join('');
  const regions = [...new Set(state.places.map((p) => p.bolge))].sort((a, b) => {
    const ia = REGION_ORDER.indexOf(a), ib = REGION_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b, 'tr');
  });
  $('#region').innerHTML = '<option value="">Tüm bölgeler</option>' + regions.map((r) => `<option ${r === state.region ? 'selected' : ''}>${esc(r)}</option>`).join('');
}

function norm(s) { return (s || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i'); }

function filtered() {
  const q = norm(state.q);
  const o = origin();
  let arr = state.places.filter((p) =>
    (!state.cats.size || state.cats.has(p.kategori)) &&
    (!state.region || p.bolge === state.region) &&
    (!state.mine || p.kaynak_tipi === 'instagram') &&
    (!q || norm([p.ad, p.alt_kategori, p.aciklama, p.bolge, p.adres, p.bora_notu].join(' ')).includes(q)));
  arr.forEach((p) => { p._d = o ? km(o, p) : null; });
  if (o) arr.sort((a, b) => a._d - b._d);
  else arr.sort((a, b) => (b.favori - a.favori) || (REGION_ORDER.indexOf(a.bolge) - REGION_ORDER.indexOf(b.bolge)) || a.ad.localeCompare(b.ad, 'tr'));
  return arr;
}

function render() {
  const arr = filtered();
  cluster.clearLayers();
  arr.forEach((p) => {
    const m = L.marker([p.lat, p.lng], { icon: pinIcon(p), title: p.ad });
    m.on('click', () => openCard(p));
    p._m = m;
    cluster.addLayer(m);
  });
  const o = origin();
  if (originMarker) { map.removeLayer(originMarker); originMarker = null; }
  if (o) {
    originMarker = L.marker([o.lat, o.lng], { icon: L.divIcon({ className: '', html: `<div class="pin home"><span>${state.mode === 'home' ? '🏠' : '🧭'}</span></div>`, iconSize: [28, 28], iconAnchor: [14, 28] }), zIndexOffset: 1000, interactive: false }).addTo(map);
  }
  $('#count').textContent = `${arr.length} mekan`;
  $('#distLabel').textContent = o ? (state.mode === 'home' ? 'Evden uzaklık (kuş uçuşu)' : 'Senden uzaklık (kuş uçuşu)') : '';
  $('#distBtn').classList.toggle('on', !!o);
  $('#mineBtn').classList.toggle('on', state.mine);
  $('#list').innerHTML = arr.map((p) => {
    const c = CATS[p.kategori] || CATS.gezi;
    return `<li data-id="${esc(p.id)}" class="${state.selected === p.id ? 'sel' : ''}">
      <div class="ic" style="background:${c.hex}22;color:${c.hex}">${c.e}</div>
      <div><div class="t">${esc(p.ad)}${p.kaynak_tipi === 'instagram' ? '<span class="badge">★ kaydettim</span>' : ''}${p.durum === 'taslak' ? '<span class="badge draft">taslak</span>' : ''}</div>
      <div class="m">${esc(p.alt_kategori || c.ad)} · ${esc(p.bolge)}</div></div>
      <div class="d">${fmtKm(p._d)}</div></li>`;
  }).join('') || '<li><div class="m">Bu filtrelerle mekan yok.</div></li>';
}

/* ---------- Card ---------- */
function openCard(p, fly) {
  state.selected = p.id;
  history.replaceState(null, '', '#p=' + encodeURIComponent(p.id));
  const c = CATS[p.kategori] || CATS.gezi;
  const o = origin();
  const d = o ? km(o, p) : null;
  const srcs = (p.kaynaklar || []).filter((s) => safeUrl(s.url));
  const dir = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;
  $('#card').innerHTML = `
    <button class="x" aria-label="Kapat">✕</button>
    <h2>${esc(p.ad)}</h2>
    <div class="meta"><span class="tag" style="background:${c.hex}">${c.e} ${c.ad}</span>
      <span>${esc(p.alt_kategori || '')}</span><span>· ${esc(p.bolge)}</span>
      ${d != null ? `<span>· <b style="color:var(--accent)">${fmtKm(d)}</b> ${state.mode === 'home' ? 'evden' : 'senden'}</span>` : ''}
      ${p.fiyat ? `<span>· ${esc(p.fiyat)}</span>` : ''}</div>
    ${p.aciklama ? `<p>${esc(p.aciklama)}</p>` : ''}
    ${p.bora_notu ? `<div class="note-box"><b>Bora'nın notu:</b> ${esc(p.bora_notu)}</div>` : ''}
    ${p.durum_notu ? `<div class="note-box warn"><b>Dikkat:</b> ${esc(p.durum_notu)}</div>` : ''}
    ${p.koordinat_guven === 'dusuk' ? `<div class="note-box warn">Konum yaklaşık; gitmeden önce “Haritada aç” ile kontrol et.</div>` : ''}
    ${p.adres ? `<div class="small">📍 ${esc(p.adres)}</div>` : ''}
    <div class="actions">
      <a class="btn primary" href="${dir}" target="_blank" rel="noopener">🚗 Yol tarifi</a>
      ${safeUrl(p.maps) ? `<a class="btn" href="${esc(p.maps)}" target="_blank" rel="noopener">🗺️ Haritada aç</a>` : ''}
      ${safeUrl(p.web) ? `<a class="btn" href="${esc(p.web)}" target="_blank" rel="noopener">🌐 Web sitesi</a>` : ''}
      ${safeUrl(p.instagram) ? `<a class="btn" href="${esc(p.instagram)}" target="_blank" rel="noopener">📸 Instagram</a>` : ''}
      <button class="btn" id="shareBtn">🔗 Paylaş</button>
    </div>
    ${srcs.length ? `<div class="src"><h4>Öneriler ve yorumlar</h4>${srcs.map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.baslik || s.url)} ↗</a>`).join('')}</div>` : ''}
    ${state.admin ? `<div class="actions"><button class="btn" id="editBtn">✏️ Düzenle</button><button class="btn" id="moveBtn">📌 Konumu düzelt</button><button class="btn danger" id="delBtn">🗑️ Sil</button></div>` : ''}`;
  $('#card').classList.remove('hidden');
  $('#card .x').onclick = closeCard;
  $('#shareBtn').onclick = async () => {
    const url = location.href.split('#')[0] + '#p=' + encodeURIComponent(p.id);
    if (navigator.share) { try { await navigator.share({ title: p.ad, url }); } catch (e) {} }
    else { await navigator.clipboard.writeText(url); toast('Link kopyalandı'); }
  };
  if (state.admin) {
    $('#editBtn').onclick = () => openEditor(p);
    $('#delBtn').onclick = () => delPlace(p);
    $('#moveBtn').onclick = () => startPick((ll) => savePatch(p, { lat: ll.lat, lng: ll.lng, koordinat_kaynagi: 'Bora haritada düzeltti', koordinat_guven: 'yuksek' }), [p.lat, p.lng]);
  }
  document.querySelectorAll('#list li').forEach((li) => li.classList.toggle('sel', li.dataset.id === p.id));
  if (fly || map.getZoom() < 13) map.flyTo([p.lat, p.lng], Math.max(map.getZoom(), 15), { duration: 0.6 });
  else map.panTo([p.lat, p.lng]);
}
function closeCard() {
  $('#card').classList.add('hidden'); state.selected = null;
  history.replaceState(null, '', location.pathname + location.search);
  document.querySelectorAll('#list li.sel').forEach((li) => li.classList.remove('sel'));
}

/* ---------- UI events ---------- */
$('#cats').onclick = (e) => {
  const b = e.target.closest('.chip'); if (!b) return;
  const c = b.dataset.c;
  if (!c) state.cats.clear(); else state.cats.has(c) ? state.cats.delete(c) : state.cats.add(c);
  buildFilters(); render();
};
$('#region').onchange = (e) => {
  state.region = e.target.value; render();
  const arr = filtered(); if (arr.length) map.fitBounds(L.latLngBounds(arr.map((p) => [p.lat, p.lng])).pad(0.15), { maxZoom: 14 });
};
let qT; $('#q').oninput = (e) => { clearTimeout(qT); qT = setTimeout(() => { state.q = e.target.value; render(); }, 150); };
$('#mineBtn').onclick = () => { state.mine = !state.mine; render(); };
$('#list').onclick = (e) => {
  const li = e.target.closest('li[data-id]'); if (!li) return;
  const p = state.places.find((x) => x.id === li.dataset.id); if (p) { openCard(p, true); if (innerWidth < 860) setSheet(''); }
};

/* Mobile sheet sizes */
function setSheet(cls) { const el = $('#panel'); el.classList.remove('full', 'mini'); if (cls) el.classList.add(cls); }
$('#grab').onclick = () => { const el = $('#panel'); setSheet(el.classList.contains('full') ? 'mini' : el.classList.contains('mini') ? '' : 'full'); };

function sheet(id, show) { $(id).classList.toggle('hidden', !show); }
document.querySelectorAll('.sheet .close').forEach((b) => (b.onclick = () => b.closest('.sheet').classList.add('hidden')));

function updateHomeInfo() {
  $('#homeInfo').textContent = state.home ? '' : '(önce evini ayarla)';
  $('#modeHome').disabled = !state.home;
  $('#clearHome').classList.toggle('hidden', !state.home);
}
$('#distBtn').onclick = () => { updateHomeInfo(); sheet('#distMenu', true); };
$('#distMenu').onclick = async (e) => {
  const b = e.target.closest('button[data-mode]'); if (!b) return;
  const m = b.dataset.mode;
  if (m === 'me') { if (!(await locateMe())) return; }
  setMode(m); sheet('#distMenu', false);
};
function setMode(m) { state.mode = m; localStorage.setItem('cnk_mode', m); render(); if (state.selected) { const p = state.places.find((x) => x.id === state.selected); if (p) openCard(p); } }
function locateMe() {
  return new Promise((res) => {
    if (!navigator.geolocation) { toast('Tarayıcın konum vermiyor'); return res(false); }
    navigator.geolocation.getCurrentPosition(
      (pos) => { state.me = { lat: pos.coords.latitude, lng: pos.coords.longitude }; res(true); },
      () => { toast('Konum izni verilmedi'); res(false); }, { enableHighAccuracy: true, timeout: 12000 });
  });
}
function saveHome(ll) { state.home = { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6) }; localStorage.setItem('cnk_home', JSON.stringify(state.home)); setMode('home'); toast('Ev konumun bu cihaza kaydedildi'); }
$('#setHomeGps').onclick = async () => { if (await locateMe()) { saveHome(state.me); sheet('#distMenu', false); } };
$('#setHomeMap').onclick = () => { sheet('#distMenu', false); startPick(saveHome, null, 'Evinin yerine dokun'); };
$('#clearHome').onclick = () => { state.home = null; localStorage.removeItem('cnk_home'); if (state.mode === 'home') setMode('off'); updateHomeInfo(); toast('Ev konumu silindi'); };
if (state.mode === 'me') state.mode = 'off'; // GPS is asked again each visit

/* Map pick mode */
function startPick(cb, start, text) {
  state.pickCb = cb;
  $('#pickHint').firstChild.textContent = (text || 'Haritada konuma dokun') + ' ';
  sheet('#pickHint', true);
  if (start) map.flyTo(start, 17);
  $('#card').classList.add('hidden');
}
$('#pickCancel').onclick = () => { state.pickCb = null; sheet('#pickHint', false); };
map.on('click', (e) => {
  if (!state.pickCb) return;
  const cb = state.pickCb; state.pickCb = null; sheet('#pickHint', false); cb(e.latlng);
});

function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.remove('hidden'); clearTimeout(el._t); el._t = setTimeout(() => el.classList.add('hidden'), 2200); }

/* Header height -> CSS var */
function layout() { document.documentElement.style.setProperty('--topH', $('.top').offsetHeight + 'px'); }
addEventListener('resize', layout); layout();
if (window.ResizeObserver) new ResizeObserver(layout).observe($('.top'));

/* ---------- Admin ---------- */
$('#adminBtn').onclick = async () => {
  if (state.admin) { await sb.auth.signOut(); return; }
  sheet('#login', true);
};
$('#loginForm').onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  $('#loginErr').textContent = '';
  const { error } = await sb.auth.signInWithPassword({ email: f.get('email'), password: f.get('password') });
  if (error) { $('#loginErr').textContent = 'Giriş olmadı: ' + error.message; return; }
  sheet('#login', false); e.target.reset();
};
sb.auth.onAuthStateChange((_ev, session) => {
  const was = state.admin;
  state.admin = session?.user?.id === ADMIN_ID;
  $('#adminBtn').textContent = state.admin ? 'Çıkış yap' : 'Yönetici girişi';
  let bar = $('.adminbar');
  if (state.admin && !bar) {
    bar = document.createElement('div'); bar.className = 'adminbar';
    bar.innerHTML = '<button class="btn primary" id="addBtn">＋ Mekan ekle</button>';
    document.body.appendChild(bar);
    $('#addBtn').onclick = () => openEditor(null);
  } else if (!state.admin && bar) bar.remove();
  if (was !== state.admin) load();
});

function slug(s) {
  const base = norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'mekan';
  return state.places.some((p) => p.id === base) ? base + '-' + Math.random().toString(36).slice(2, 6) : base;
}
function parseCoords(t) {
  t = (t || '').trim();
  const pats = [/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, /@(-?\d+\.\d+),(-?\d+\.\d+)/, /[?&](?:q|query|ll|destination)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/, /^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/];
  for (const re of pats) { const m = t.match(re); if (m) return { lat: +m[1], lng: +m[2] }; }
  return null;
}

function openEditor(p) {
  const isNew = !p;
  p = p || { kategori: 'yeme-icme', bolge: state.region || 'Çanakkale Merkez', lat: map.getCenter().lat, lng: map.getCenter().lng, kaynaklar: [], durum: 'yayinda', kaynak_tipi: 'kisisel', favori: false };
  const regions = [...new Set([...REGION_ORDER, ...state.places.map((x) => x.bolge)])];
  const srcText = (p.kaynaklar || []).map((s) => (s.baslik ? s.baslik + ' | ' : '') + s.url).join('\n');
  $('#editor').innerHTML = `
    <h3>${isNew ? 'Yeni mekan' : 'Düzenle: ' + esc(p.ad)}</h3>
    <form id="edForm">
      <label>Ad</label><input name="ad" required value="${esc(p.ad || '')}">
      <div class="grid2">
        <div><label>Kategori</label><select name="kategori">${Object.entries(CATS).map(([k, c]) => `<option value="${k}" ${p.kategori === k ? 'selected' : ''}>${c.ad}</option>`).join('')}</select></div>
        <div><label>Alt kategori</label><input name="alt_kategori" value="${esc(p.alt_kategori || '')}" placeholder="Balık, Kahvaltı, Plaj…"></div>
      </div>
      <label>Bölge</label><select name="bolge">${regions.map((r) => `<option ${p.bolge === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select>
      <label>Konum — Google Maps linki yapıştır ya da ara</label>
      <div class="grid2"><input id="gmLink" placeholder="Google Maps linki veya 40.15, 26.40"><input id="geoQ" placeholder="İsimle ara (Enter)"></div>
      <div class="geo-results" id="geoRes"></div>
      <div class="grid2"><input name="lat" required inputmode="decimal" value="${p.lat}"><input name="lng" required inputmode="decimal" value="${p.lng}"></div>
      <button type="button" id="pickOnMap">📌 Haritada seç / iğneyi sürükle</button>
      <label>Adres</label><input name="adres" value="${esc(p.adres || '')}">
      <label>Açıklama (herkes görür)</label><textarea name="aciklama">${esc(p.aciklama || '')}</textarea>
      <label>Bora'nın notu</label><textarea name="bora_notu">${esc(p.bora_notu || '')}</textarea>
      <div class="grid2">
        <div><label>Web sitesi</label><input name="web" value="${esc(p.web || '')}"></div>
        <div><label>Instagram</label><input name="instagram" value="${esc(p.instagram || '')}"></div>
      </div>
      <label>Öneri / yorum linkleri (her satıra bir tane: Başlık | link)</label><textarea name="kaynaklar">${esc(srcText)}</textarea>
      <div class="grid2">
        <div><label>Fiyat</label><select name="fiyat">${['', '₺', '₺₺', '₺₺₺'].map((f) => `<option ${p.fiyat === f || (!p.fiyat && !f) ? 'selected' : ''}>${f}</option>`).join('')}</select></div>
        <div><label>Durum</label><select name="durum"><option value="yayinda" ${p.durum !== 'taslak' ? 'selected' : ''}>Yayında</option><option value="taslak" ${p.durum === 'taslak' ? 'selected' : ''}>Taslak (yalnız ben)</option></select></div>
      </div>
      <div class="grid2">
        <div><label>Kaynak</label><select name="kaynak_tipi">${[['instagram', '★ Benim kaydım (Instagram)'], ['instagram-yerel', 'Yerel Instagram hesabı'], ['tiktok', 'TikTok'], ['twitter', 'Twitter/X'], ['web', 'Web'], ['kisisel', 'Kendi önerim']].map(([v, t]) => `<option value="${v}" ${p.kaynak_tipi === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        <div><label>Uyarı notu</label><input name="durum_notu" value="${esc(p.durum_notu || '')}" placeholder="ör. kışın kapalı"></div>
      </div>
      <button type="submit" class="primary">Kaydet</button>
      <p class="err" id="edErr"></p>
    </form>
    <button class="close">Vazgeç</button>`;
  sheet('#editor', true);
  $('#card').classList.add('hidden');
  const f = $('#edForm');
  const setLL = (ll, why) => {
    f.lat.value = (+ll.lat).toFixed(6); f.lng.value = (+ll.lng).toFixed(6);
    f.dataset.src = why || ''; showEditMarker();
  };
  const showEditMarker = () => {
    const ll = [+f.lat.value, +f.lng.value]; if (isNaN(ll[0]) || isNaN(ll[1])) return;
    if (!state.editMarker) {
      state.editMarker = L.marker(ll, { draggable: true, zIndexOffset: 2000, icon: L.divIcon({ className: '', html: '<div class="pin" style="background:#fff"><span>📌</span></div>', iconSize: [28, 28], iconAnchor: [14, 28] }) }).addTo(map);
      state.editMarker.on('dragend', (e) => setLL(e.target.getLatLng(), 'Bora haritada seçti'));
    } else state.editMarker.setLatLng(ll);
    map.panTo(ll);
  };
  showEditMarker();
  f.lat.onchange = f.lng.onchange = showEditMarker;
  $('#gmLink').oninput = (e) => {
    const ll = parseCoords(e.target.value);
    if (ll) { setLL(ll, 'Google Maps linki'); toast('Konum linkten alındı'); }
    else if (/goo\.gl|maps\.app/.test(e.target.value)) toast('Kısa linkten konum okunamıyor: linki tarayıcıda açıp adres çubuğundaki uzun linki yapıştır');
  };
  $('#geoQ').onkeydown = async (e) => {
    if (e.key !== 'Enter') return; e.preventDefault();
    const q = e.target.value.trim(); if (!q) return;
    $('#geoRes').innerHTML = '<span class="small">Aranıyor…</span>';
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q, format: 'json', limit: 5, countrycodes: 'tr', viewbox: '25.5,40.7,27.5,39.3', bounded: 0 }));
      const js = await r.json();
      $('#geoRes').innerHTML = js.length ? js.map((x, i) => `<button type="button" data-i="${i}">${esc(x.display_name)}</button>`).join('') : '<span class="small">Bulunamadı. Google Maps linki yapıştır ya da haritada seç.</span>';
      $('#geoRes').onclick = (ev) => { const b = ev.target.closest('button[data-i]'); if (!b) return; const x = js[b.dataset.i]; setLL({ lat: x.lat, lng: x.lon }, 'OpenStreetMap ' + x.osm_type + ' ' + x.osm_id); if (!f.adres.value) f.adres.value = x.display_name.split(',').slice(0, 4).join(','); $('#geoRes').innerHTML = ''; };
    } catch (err) { $('#geoRes').innerHTML = '<span class="small">Arama çalışmadı.</span>'; }
  };
  $('#pickOnMap').onclick = () => { sheet('#editor', false); startPick((ll) => { setLL(ll, 'Bora haritada seçti'); sheet('#editor', true); }, null, 'Mekanın yerine dokun'); };
  $('#editor .close').onclick = closeEditor;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    const lat = parseFloat(String(v.lat).replace(',', '.')), lng = parseFloat(String(v.lng).replace(',', '.'));
    if (isNaN(lat) || isNaN(lng) || lat < 35 || lat > 43 || lng < 25 || lng > 45) { $('#edErr').textContent = 'Konum geçersiz görünüyor.'; return; }
    const kaynaklar = v.kaynaklar.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const i = l.lastIndexOf('|'); const url = (i >= 0 ? l.slice(i + 1) : l).trim(); const baslik = i >= 0 ? l.slice(0, i).trim() : '';
      return { baslik: baslik || url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60), url };
    }).filter((s) => safeUrl(s.url));
    const row = {
      ad: v.ad.trim(), kategori: v.kategori, alt_kategori: v.alt_kategori.trim() || null, bolge: v.bolge, adres: v.adres.trim() || null,
      lat, lng, aciklama: v.aciklama.trim() || null, bora_notu: v.bora_notu.trim() || null, web: v.web.trim() || null, instagram: v.instagram.trim() || null,
      kaynaklar, fiyat: v.fiyat || null, durum: v.durum, kaynak_tipi: v.kaynak_tipi, durum_notu: v.durum_notu.trim() || null,
    };
    if (f.dataset.src) { row.koordinat_kaynagi = f.dataset.src; row.koordinat_guven = 'yuksek'; }
    if (isNew) { row.id = slug(row.ad); row.maps = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`; if (!f.dataset.src) row.koordinat_guven = 'orta'; }
    else if (f.dataset.src) row.maps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(row.ad)}%20${lat},${lng}`;
    const q = isNew ? sb.from(TABLE).insert(row).select().single() : sb.from(TABLE).update(row).eq('id', p.id).select().single();
    const { data, error } = await q;
    if (error) { $('#edErr').textContent = 'Kaydedilemedi: ' + error.message; return; }
    closeEditor(); toast('Kaydedildi');
    await load();
    const np = state.places.find((x) => x.id === data.id); if (np) openCard(np, true);
  };
}
function closeEditor() { sheet('#editor', false); if (state.editMarker) { map.removeLayer(state.editMarker); state.editMarker = null; } }

async function savePatch(p, patch) {
  const { error } = await sb.from(TABLE).update(patch).eq('id', p.id);
  if (error) { toast('Kaydedilemedi'); return; }
  toast('Konum güncellendi'); await load();
  const np = state.places.find((x) => x.id === p.id); if (np) openCard(np);
}
async function delPlace(p) {
  if (!confirm(`"${p.ad}" kalıcı olarak silinsin mi? Bu geri alınamaz.\n\nSadece gizlemek istersen Düzenle → Durum: Taslak seç.`)) return;
  const { error } = await sb.from(TABLE).delete().eq('id', p.id);
  if (error) { toast('Silinemedi'); return; }
  closeCard(); toast('Silindi'); load();
}

load();
