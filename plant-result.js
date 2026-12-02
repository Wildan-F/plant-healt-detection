(function () {
'use strict';
// Kartu "Hasil Analisis Tanaman". Dipakai nanti oleh app.js:
//   PlantResult.loading();      -> saat gambar sedang dikirim ke Python
//   PlantResult.show(data);     -> saat hasil dari Python sudah datang
//   PlantResult.error('pesan'); -> bila gagal
//   PlantResult.clear();        -> kembali ke keadaan kosong
const root = document.getElementById('plant-result');
const badge = document.getElementById('plant-badge');
if (!root) return;

const LOW_CONFIDENCE = 0.6;
const NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  leaf: 'M5 19c0-8 4-13 14-14 0 10-5 14-13 14M5 19c2-4 5-7 9-9',
  flask: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3',
  drop: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z',
  heal: 'M12 5v14M5 12h14',
};

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function icon(name) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', ICONS[name]); p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '2'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round');
  s.appendChild(p); return s;
}
function fact(cls, iconName, title, body) {
  const box = el('div', 'plant-fact ' + cls);
  const h = el('h3'); h.append(icon(iconName), title);
  box.append(h);
  if (Array.isArray(body)) {
    const ul = el('ul', 'plant-steps');
    body.forEach((t) => ul.appendChild(el('li', '', t)));
    box.appendChild(ul);
  } else box.appendChild(el('p', '', body || '—'));
  return box;
}
function setBadge(text, state) {
  badge.textContent = text;
  badge.className = 'plant-badge' + (state ? ' is-' + state : '');
}
const pct = (v) => Math.round(v * 100) + '%';

function clear() {
  setBadge('Belum ada', '');
  const box = el('div', 'plant-empty');
  box.appendChild(icon('leaf'));
  box.append(el('strong', '', 'Belum ada hasil analisis'), el('span', '', 'Pilih gambar daun, lalu hasil diagnosis dan perawatannya muncul di sini.'));
  const demo = el('button', 'button button-secondary', 'Lihat contoh tampilan');
  demo.type = 'button'; demo.addEventListener('click', demoToggle);
  box.appendChild(demo);
  root.replaceChildren(box);
}
function loading() {
  setBadge('Menganalisis', 'loading');
  const box = el('div', 'plant-loading'); box.setAttribute('role', 'status');
  box.append(el('span', 'plant-spinner'), el('span', '', 'Menganalisis gambar…'));
  root.replaceChildren(box);
}
function error(msg) {
  setBadge('Gagal', 'sick');
  const box = el('div', 'plant-empty');
  box.append(el('strong', '', 'Analisis gagal'), el('span', '', msg || 'Server Python tidak merespons. Pastikan server sudah berjalan, lalu coba lagi.'));
  root.replaceChildren(box);
}

function show(d) {
  const healthy = !!d.sehat;
  const frag = document.createDocumentFragment();
  setBadge(healthy ? 'Sehat' : 'Terindikasi sakit', healthy ? 'healthy' : 'sick');

  const hero = el('div', 'plant-hero ' + (healthy ? 'is-healthy' : 'is-sick'));
  const left = el('div');
  left.append(el('p', 'plant-species', d.tanaman || 'Tanaman'), el('h3', 'plant-diagnosis', healthy ? 'Tanaman tampak sehat' : d.penyakit));
  if (!healthy && d.tingkat) left.appendChild(el('span', 'plant-sev sev-' + String(d.tingkat).toLowerCase(), 'Tingkat keparahan: ' + d.tingkat));
  const right = el('div');
  const lbl = el('div', 'plant-conf-label'); lbl.append(el('span', '', 'Tingkat keyakinan'), el('b', '', pct(d.confidence)));
  const bar = el('div', 'bar'); const fill = el('i'); fill.style.setProperty('--w', pct(d.confidence)); bar.appendChild(fill);
  right.append(lbl, bar);
  hero.append(left, right);
  frag.appendChild(hero);

  if (d.confidence < LOW_CONFIDENCE) {
    frag.appendChild(el('div', 'plant-warn', 'Hasil kurang meyakinkan. Coba foto ulang dengan cahaya cukup dan daun terlihat jelas.'));
  }

  const facts = el('div', 'plant-facts');
  if (!healthy) facts.appendChild(fact('', 'flask', 'Penyebab', d.penyebab));
  facts.appendChild(fact('water', 'drop', 'Kebutuhan air', d.penyiraman));
  facts.appendChild(fact('', healthy ? 'leaf' : 'heal', healthy ? 'Tips perawatan' : 'Penanganan', d.penanganan));
  frag.appendChild(facts);

  if (Array.isArray(d.top3) && d.top3.length > 1) {
    const alt = el('div', 'plant-alt'); alt.appendChild(el('h3', '', 'Kemungkinan lain'));
    d.top3.forEach(([name, score]) => {
      const row = el('div', 'plant-alt-row');
      const b = el('div', 'bar'); const f = el('i'); f.style.setProperty('--w', pct(score)); b.appendChild(f);
      row.append(el('span', '', name), b, el('span', '', pct(score)));
      alt.appendChild(row);
    });
    frag.appendChild(alt);
  }
  frag.appendChild(el('p', 'plant-disclaimer', 'Hasil ini perkiraan dari model AI, bukan diagnosis ahli. Untuk kasus serius, konsultasikan dengan penyuluh pertanian.'));
  root.replaceChildren(frag);
}

/* ---- Data contoh (hanya untuk melihat tampilan) ---- */
const DEMO = [
  { tanaman: 'Tomat', sehat: false, penyakit: 'Hawar daun (Late blight)', confidence: 0.93, tingkat: 'Tinggi',
    penyebab: 'Jamur Phytophthora infestans, berkembang saat lembap dan sejuk.',
    penyiraman: 'Siram pagi hari, sekali sehari di pangkal tanaman. Hindari membasahi daun.',
    penanganan: ['Buang dan musnahkan daun yang terinfeksi', 'Kurangi kelembapan dan perbaiki sirkulasi udara', 'Semprot fungisida sesuai anjuran kemasan'],
    top3: [['Tomato___Late_blight', 0.93], ['Tomato___Early_blight', 0.05], ['Tomato___healthy', 0.01]] },
  { tanaman: 'Tomat', sehat: true, confidence: 0.45,
    penyiraman: 'Siram sekali sehari, pagi atau sore, jaga tanah tetap lembap tapi tidak becek.',
    penanganan: ['Beri pupuk berimbang tiap 2 minggu', 'Pastikan tanaman mendapat sinar matahari 6 jam sehari'],
    top3: [['Tomato___healthy', 0.45], ['Tomato___Leaf_Mold', 0.32], ['Tomato___Septoria_leaf_spot', 0.18]] },
];
let demoIdx = 0;
function demoToggle() { show(DEMO[demoIdx++ % DEMO.length]); }

window.PlantResult = { show, loading, error, clear, demo: demoToggle };
clear();
})();
