/* 雙北機車停車地圖 */
(() => {
  'use strict';

  const COLORS = ['#0f766e', '#7c3aed', '#2563eb', '#d97706'];
  const NEAR_LIMIT = 30;
  const $ = (s) => document.querySelector(s);

  // ---------- map ----------
  const map = L.map('map', { zoomControl: false, preferCanvas: true }).setView([25.0418, 121.5440], 14);
  L.control.zoom({ position: 'topright' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);

  const catLayers = [0, 1, 2, 3].map(() => L.markerClusterGroup({
    chunkedLoading: true, maxClusterRadius: 50, disableClusteringAtZoom: 18, showCoverageOnHover: false,
    iconCreateFunction: (c) => {
      const n = c.getAllChildMarkers().reduce((s, m) => s + m.options.n, 0);
      return L.divIcon({ html: `<div>${n > 999 ? Math.round(n / 100) / 10 + 'k' : n}</div>`, className: 'marker-cluster', iconSize: [40, 40] });
    },
  }));
  const lotLayer = L.markerClusterGroup({
    chunkedLoading: true, maxClusterRadius: 40, showCoverageOnHover: false,
    iconCreateFunction: (c) => L.divIcon({ html: `<div>P${c.getChildCount()}</div>`, className: 'marker-cluster lots', iconSize: [40, 40] }),
  });

  const bayLayer = L.markerClusterGroup({
    chunkedLoading: true, maxClusterRadius: 40, showCoverageOnHover: false, disableClusteringAtZoom: 17,
    iconCreateFunction: (c) => {
      const n = c.getAllChildMarkers().reduce((s, m) => s + m.options.n, 0);
      return L.divIcon({ html: `<div>${n}</div>`, className: 'marker-cluster bays', iconSize: [40, 40] });
    },
  });
  const BAY_COLOR = '#0891b2';
  const PREC = { house: '門牌', poi: '地標', road: '約略（只定位到路段）' };

  // all points (spots + lots + bays) for nearest search
  const points = [];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const navUrl = (lat, lon) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=driving`;

  function pinIcon(n, color) {
    const size = n >= 50 ? 30 : n >= 10 ? 26 : 22;
    return L.divIcon({ className: '', html: `<div class="pin" style="background:${color};width:${size}px;height:${size}px">${n}</div>`, iconSize: [size, size] });
  }
  const lotIcon = (n) => L.divIcon({ className: '', html: `<div class="pin pin-lot" style="width:30px;height:24px">P</div>`, iconSize: [30, 24] });

  function spotPopup(p) {
    return `<div class="pop"><h3>${esc(p.title)}</h3>
      <p>${esc(p.catName)}：約 <b>${p.n}</b> 格</p>
      <p>${esc(p.city)}${p.area ? ' ' + esc(p.area) : ''}</p>
      ${p.fee ? `<p>收費：${esc(p.fee)}</p>` : ''}
      ${distLine(p)}
      <a class="btn" href="${navUrl(p.lat, p.lon)}" target="_blank" rel="noopener">Google 導航</a></div>`;
  }
  function bayIcon(p) {
    const approx = p.prec === 'road';
    return L.divIcon({ className: '', html: `<div class="pin pin-bay${approx ? ' approx' : ''}" style="width:26px;height:22px">${p.n}</div>`, iconSize: [26, 22] });
  }
  function bayPopup(p) {
    const q = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('新北市' + p.area + p.addr)}`;
    return `<div class="pop"><h3>${esc(p.addr)}</h3>
      <p>新北市機車停車彎：<b>${p.n}</b> 格</p>
      <p>新北市${esc(p.area)}</p>
      <p>位置精度：${esc(PREC[p.prec] || '')}${p.prec === 'road' ? '<br>實際位置可能差幾百公尺，請用地址確認' : ''}</p>
      ${distLine(p)}
      <a class="btn" href="${navUrl(p.lat, p.lon)}" target="_blank" rel="noopener">Google 導航</a>
      <a class="btn" style="background:#475569" href="${q}" target="_blank" rel="noopener">查地址</a></div>`;
  }
  function lotPopup(p) {
    return `<div class="pop"><h3>${esc(p.title)}</h3>
      <p>機車位：<b>${p.n}</b></p>
      <p>${esc(p.addr)}</p>
      ${p.time ? `<p>營業：${esc(p.time)}</p>` : ''}
      ${p.fee ? `<p>收費：${esc(p.fee)}</p>` : ''}
      ${distLine(p)}
      <a class="btn" href="${navUrl(p.lat, p.lon)}" target="_blank" rel="noopener">Google 導航</a></div>`;
  }
  function distLine(p) {
    if (!myPos) return '';
    return `<p>距離你約 <b>${fmtDist(haversine(myPos.lat, myPos.lon, p.lat, p.lon))}</b></p>`;
  }

  // ---------- data ----------
  async function loadJSON(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r.json();
  }

  async function loadData() {
    const [spots, lots, bays] = await Promise.all([
      loadJSON('data/spots.json'), loadJSON('data/lots.json'), loadJSON('data/bays.json'),
    ]);
    const perCat = [[], [], [], []];
    for (const row of spots.rows) {
      const [lat, lon, n, cat, road, area, city, fee] = row;
      const p = {
        kind: 'spot', lat, lon, n, cat, catName: spots.cats[cat],
        title: spots.roads[road] || '（未命名路段）', area: spots.areas[area], city: spots.cities[city], fee: spots.fees[fee],
      };
      const m = L.marker([lat, lon], { icon: pinIcon(n, COLORS[cat]), n });
      m.bindPopup(() => spotPopup(p));
      p.marker = m;
      perCat[cat].push(m);
      points.push(p);
    }
    perCat.forEach((ms, i) => catLayers[i].addLayers(ms));

    const lotMarkers = [];
    for (const l of lots.lots) {
      const p = { kind: 'lot', lat: l.lat, lon: l.lon, n: l.n, title: l.name, addr: l.addr, fee: l.fee, time: l.time, city: l.city };
      const m = L.marker([l.lat, l.lon], { icon: lotIcon(l.n), n: l.n });
      m.bindPopup(() => lotPopup(p));
      p.marker = m;
      lotMarkers.push(m);
      points.push(p);
    }
    lotLayer.addLayers(lotMarkers);

    const bayMarkers = [];
    for (const b of bays.bays) {
      if (b.lat == null) continue;
      const p = { kind: 'bay', lat: b.lat, lon: b.lon, n: b.n, title: b.addr, addr: b.addr, area: b.area, prec: b.prec, city: '新北市' };
      const m = L.marker([b.lat, b.lon], { icon: bayIcon(p), n: b.n });
      m.bindPopup(() => bayPopup(p));
      p.marker = m;
      b.point = p;
      bayMarkers.push(m);
      points.push(p);
    }
    bayLayer.addLayers(bayMarkers);

    applyLayerToggles();
    setupBays(bays.bays);
    const m = spots.meta;
    $('#meta').textContent = `資料更新：${m.updated}｜臺北路邊機車格 ${m.taipei_cells.toLocaleString()} 格、新北收費路段機車格 ${m.ntpc_cells} 格、停車場 ${m.lots} 處、新北停車彎 ${m.bays} 處（${m.bays_located ?? 0} 處有推算座標）`;
    refreshNear();
  }

  // ---------- layers ----------
  function applyLayerToggles() {
    catLayers.forEach((lyr, i) => toggle(lyr, $(`#lyr-${i}`).checked));
    toggle(lotLayer, $('#lyr-lots').checked);
    toggle(bayLayer, $('#lyr-bays').checked);
    refreshNear();
  }
  function toggle(lyr, on) {
    if (on && !map.hasLayer(lyr)) map.addLayer(lyr);
    if (!on && map.hasLayer(lyr)) map.removeLayer(lyr);
  }
  [0, 1, 2, 3].forEach((i) => $(`#lyr-${i}`).addEventListener('change', applyLayerToggles));
  $('#lyr-lots').addEventListener('change', applyLayerToggles);
  $('#lyr-bays').addEventListener('change', applyLayerToggles);
  function visible(p) {
    if (p.kind === 'lot') return $('#lyr-lots').checked;
    if (p.kind === 'bay') return $('#lyr-bays').checked;
    return $(`#lyr-${p.cat}`).checked;
  }

  // ---------- distance ----------
  function haversine(lat1, lon1, lat2, lon2) {
    const R = 6371000, toR = Math.PI / 180;
    const dLat = (lat2 - lat1) * toR, dLon = (lon2 - lon1) * toR;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }
  const fmtDist = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} 公尺` : `${(m / 1000).toFixed(1)} 公里`);

  // ---------- nearby list ----------
  let myPos = null;
  function refreshNear() {
    if (!points.length) return;
    const origin = myPos || (() => { const c = map.getCenter(); return { lat: c.lat, lon: c.lng }; })();
    // cheap prefilter by bounding box (~3 km), widen if too few
    let cand = [];
    for (const span of [0.03, 0.08, 0.3]) {
      cand = points.filter((p) => visible(p) && Math.abs(p.lat - origin.lat) < span && Math.abs(p.lon - origin.lon) < span);
      if (cand.length >= NEAR_LIMIT) break;
    }
    const list = cand.map((p) => ({ p, d: haversine(origin.lat, origin.lon, p.lat, p.lon) }))
      .sort((a, b) => a.d - b.d).slice(0, NEAR_LIMIT);
    $('#near-status').textContent = myPos
      ? `離你最近的 ${list.length} 個（GPS 精度約 ${Math.round(myPos.acc)} 公尺）`
      : '以地圖中心計算。按右下角 ◎ 改用你的 GPS 位置。';
    const ol = $('#near-list');
    ol.replaceChildren(...list.map(({ p, d }) => {
      const li = document.createElement('li');
      const color = p.kind === 'lot' ? '#be123c' : p.kind === 'bay' ? BAY_COLOR : COLORS[p.cat];
      const label = p.kind === 'lot' ? `停車場｜機車位 ${p.n}`
        : p.kind === 'bay' ? `新北停車彎｜${p.n} 格｜${p.area}${p.prec === 'road' ? '｜位置約略' : ''}`
        : `${p.catName}｜約 ${p.n} 格｜${p.city}${p.area ? ' ' + p.area : ''}`;
      li.innerHTML = `<button class="item"><span class="badge" style="background:${color}">${p.kind === 'lot' ? 'P' : p.n}</span>
        <span class="txt"><div class="t1">${esc(p.title)}</div><div class="t2">${esc(label)}</div></span>
        <span class="dist">${fmtDist(d)}</span></button>`;
      li.querySelector('button').addEventListener('click', () => focusPoint(p));
      return li;
    }));
  }

  function focusPoint(p) {
    if (window.innerWidth < 900) setSheet(false);
    const layer = p.kind === 'lot' ? lotLayer : p.kind === 'bay' ? bayLayer : catLayers[p.cat];
    if (!map.hasLayer(layer)) map.addLayer(layer);
    layer.zoomToShowLayer(p.marker, () => p.marker.openPopup());
  }

  let moveTimer;
  map.on('moveend', () => { if (!myPos) { clearTimeout(moveTimer); moveTimer = setTimeout(refreshNear, 200); } });

  // ---------- GPS ----------
  let watchId = null, meMarker = null, accCircle = null, firstFix = true;
  function startLocate() {
    if (!('geolocation' in navigator)) return toast('這個瀏覽器不支援定位');
    if (watchId !== null) {
      if (myPos) map.flyTo([myPos.lat, myPos.lon], Math.max(map.getZoom(), 17));
      return;
    }
    $('#btn-locate').classList.add('busy');
    firstFix = true;
    watchId = navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
  }
  function onPos(pos) {
    const { latitude: lat, longitude: lon, accuracy: acc } = pos.coords;
    const moved = !myPos || haversine(myPos.lat, myPos.lon, lat, lon) > 15;
    myPos = { lat, lon, acc };
    $('#btn-locate').classList.remove('busy');
    $('#btn-locate').classList.add('on');
    if (!meMarker) {
      accCircle = L.circle([lat, lon], { radius: acc, color: '#2563eb', weight: 1, fillOpacity: 0.1, interactive: false }).addTo(map);
      meMarker = L.marker([lat, lon], { icon: L.divIcon({ className: '', html: '<div class="me"></div>', iconSize: [18, 18] }), zIndexOffset: 1000, interactive: false }).addTo(map);
    } else {
      meMarker.setLatLng([lat, lon]);
      accCircle.setLatLng([lat, lon]).setRadius(acc);
    }
    if (firstFix) {
      firstFix = false;
      map.flyTo([lat, lon], 17);
      setSheet(true);
      selectTab('near');
    }
    if (moved || firstFix) refreshNear();
  }
  function onPosErr(err) {
    $('#btn-locate').classList.remove('busy');
    const msg = err.code === 1 ? '沒有定位權限：請在瀏覽器或手機設定允許此網站使用位置' : err.code === 3 ? '定位逾時，請到空曠處再試' : '無法取得位置';
    toast(msg);
    if (err.code === 1 && watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  }
  $('#btn-locate').addEventListener('click', startLocate);

  // ---------- New Taipei bays ----------
  function setupBays(bays) {
    const sel = $('#bay-area');
    [...new Set(bays.map((b) => b.area))].sort().forEach((a) => sel.add(new Option(a, a)));
    const render = () => {
      const a = sel.value, q = $('#bay-q').value.trim();
      const rows = bays.filter((b) => (!a || b.area === a) && (!q || b.addr.includes(q))).slice(0, 300);
      $('#bay-list').replaceChildren(...rows.map((b) => {
        const li = document.createElement('li');
        const url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('新北市' + b.area + b.addr)}`;
        const tag = !b.point ? '<span class="tag">無座標</span>' : b.prec === 'road' ? '<span class="tag">約略</span>' : '';
        const inner = `<span class="badge" style="background:${BAY_COLOR}">${b.n}</span>
          <span class="txt"><div class="t1">${esc(b.addr)}</div><div class="t2">新北市${esc(b.area)}｜機車停車彎 ${b.n} 格${tag}</div></span>`;
        if (b.point) {
          li.innerHTML = `<button class="item">${inner}</button>`;
          li.querySelector('button').addEventListener('click', () => focusPoint(b.point));
        } else {
          li.innerHTML = `<a class="item" href="${url}" target="_blank" rel="noopener">${inner}</a>`;
        }
        return li;
      }));
    };
    sel.addEventListener('change', render);
    $('#bay-q').addEventListener('input', render);
    render();
  }

  // ---------- sheet & tabs ----------
  function setSheet(open) {
    $('#sheet').classList.toggle('collapsed', !open);
    document.body.classList.toggle('sheet-open', open);
  }
  $('#sheet-handle').addEventListener('click', () => setSheet($('#sheet').classList.contains('collapsed')));
  function selectTab(name) {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('hidden', p.id !== `panel-${name}`));
  }
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => { selectTab(t.dataset.tab); setSheet(true); }));

  // ---------- misc ----------
  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 4000);
  }
  $('#btn-info').addEventListener('click', () => $('#info').showModal());

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  loadData().catch((e) => { console.error(e); toast('資料載入失敗，請稍後重新整理'); });
})();
