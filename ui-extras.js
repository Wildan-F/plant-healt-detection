(function () {
'use strict';
// Lapisan UI tambahan (script biasa, bukan module): ringkasan, info tile, slider, Export CSV, peringatan.
const $ = (id) => document.getElementById(id);
const PALETTE = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#dc2626', '#0891b2', '#db2777', '#65a30d'];
const colorFor = (name) => { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };

const list = $('detection-list'), summary = $('summary-list');
const conf = $('confidence'), chipConf = $('chip-confidence'), confOut = $('confidence-value');
const csvBtn = $('export-csv'), pauseBtn = $('pause-btn');
const stopBtn = $('stop-camera'), indicator = $('status-indicator');
const MAX_LOG = 20000;
const log = [];
let lastSig = '';

/* ---- Slider: fill, chip & output selalu mengikuti nilai ASLI input ---- */
function syncConfidence() {
  const min = +conf.min, max = +conf.max, v = Math.min(max, Math.max(min, +conf.value));
  const pct = (v - min) / (max - min);
  const thumb = 20;
  conf.style.setProperty('--fill', `calc(${thumb / 2}px + ${pct} * (100% - ${thumb}px))`);
  const txt = v.toFixed(2);
  if (chipConf.textContent !== txt) chipConf.textContent = txt;
  if (confOut.textContent !== txt) confOut.textContent = txt;
}
['input', 'change', 'pointermove', 'keyup'].forEach((ev) => conf.addEventListener(ev, syncConfidence));
setInterval(syncConfidence, 200);
syncConfidence();

/* ---- Ringkasan + Info dari #detection-list ---- */
function readDetections() {
  return [...list.querySelectorAll('.detection-item')].map((el) => ({
    name: (el.querySelector('.detection-name')?.textContent || '').trim(),
    score: parseFloat(el.querySelector('.detection-score')?.textContent) || 0,
    color: el.querySelector('.detection-swatch')?.style.getPropertyValue('--swatch').trim() || '',
  })).filter((d) => d.name);
}
function renderSummary() {
  const dets = readDetections();
  const sig = dets.map((d) => d.name + d.score).join('|');
  if (sig === lastSig) return; lastSig = sig;

  const counts = new Map();
  dets.forEach((d) => {
    const e = counts.get(d.name) || { qty: 0, color: d.color || colorFor(d.name) };
    e.qty++; counts.set(d.name, e);
  });
  summary.replaceChildren();
  if (!counts.size) {
    summary.innerHTML = '<div class="summary-empty">Belum ada objek terdeteksi.</div>';
  }
  [...counts].sort((a, b) => b[1].qty - a[1].qty).forEach(([name, { qty, color }]) => {
    const row = document.createElement('div');
    row.className = 'summary-item'; row.style.setProperty('--c', color);
    const n = document.createElement('span'); n.className = 'name'; n.textContent = name;
    const q = document.createElement('span'); q.className = 'qty'; q.textContent = qty;
    row.append(n, q); summary.appendChild(row);
  });
  $('info-classes').textContent = counts.size + ' kelas';
  $('metric-classes').textContent = counts.size || '—';

  if (dets.length) {
    const t = new Date().toISOString();
    dets.forEach((d) => log.push([t, d.name, d.score]));
    if (log.length > MAX_LOG) log.splice(0, log.length - MAX_LOG);
  }
  if (csvBtn) {
    csvBtn.disabled = log.length === 0;
    csvBtn.title = log.length ? `${log.length} baris tercatat` : '';
  }
}
new MutationObserver(renderSummary).observe(list, { childList: true, subtree: true, characterData: true });

/* ---- Export CSV ---- */
csvBtn?.addEventListener('click', () => {
  const rows = [['waktu', 'kelas', 'confidence_persen'], ...log]
    .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','));
  const url = URL.createObjectURL(new Blob(['\ufeff' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `deteksi-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv` });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

/* ---- Tile Kamera / Status / Model ---- */
function syncTiles() {
  const camOn = !stopBtn.disabled;
  const paused = pauseBtn.classList.contains('is-paused');
  $('info-camera').textContent = camOn ? 'Aktif' : 'Nonaktif';
  $('tile-camera').classList.toggle('is-off', !camOn);

  const err = indicator.classList.contains('is-error');
  const loading = indicator.classList.contains('is-loading');
  const ready = indicator.classList.contains('is-ready');
  const state = err ? 'Error' : loading ? 'Memuat' : paused ? 'Dijeda' : camOn ? 'Berjalan' : ready ? 'Siap' : 'Menunggu';
  $('info-status').textContent = state;
  const tile = $('tile-status');
  tile.classList.toggle('is-error', state === 'Error');
  tile.classList.toggle('is-off', state === 'Menunggu');
}
const attrObs = new MutationObserver(syncTiles);
attrObs.observe(stopBtn, { attributes: true, attributeFilter: ['disabled'] });
attrObs.observe(indicator, { attributes: true, attributeFilter: ['class'] });
attrObs.observe(pauseBtn, { attributes: true, attributeFilter: ['class'] });
syncTiles();

// Input model sudah tidak ada di halaman; kalau ada, info model tetap disinkronkan.
const modelPathEl = $('model-path'), modelLabelEl = $('model-file-label');
function syncModel() {
  const file = modelLabelEl ? modelLabelEl.textContent.trim() : '';
  const name = /\.onnx$/i.test(file) ? file : ((modelPathEl?.value || '').split('/').pop() || 'model.onnx');
  $('info-model').textContent = name.replace(/\.onnx$/i, '').replace(/^yolo26/i, 'YOLO26 ');
}
if (modelPathEl || modelLabelEl) {
  modelPathEl?.addEventListener('input', syncModel);
  if (modelLabelEl) new MutationObserver(syncModel).observe(modelLabelEl, { childList: true, characterData: true, subtree: true });
  syncModel();
}

/* ---- Peringatan: dibuka lewat file:// atau modul gagal dimuat ---- */
function showProblem(msg) {
  $('status-text').textContent = msg;
  indicator.className = 'status-indicator is-error';
  $('model-state').textContent = 'TIDAK BISA MEMUAT';
}
if (location.protocol === 'file:') {
  showProblem('Halaman dibuka langsung dari folder (file://). Jalankan server lokal: python -m http.server 8000, lalu buka http://localhost:8000');
} else {
  setTimeout(() => {
    if (!window.__appReady) showProblem('Modul aplikasi gagal dimuat. Periksa koneksi internet (esm.sh) dan Console browser (F12).');
  }, 4000);
}
})();
