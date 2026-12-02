(function () {
'use strict';
// Tema terang/gelap + tombol refresh pada kartu "Hasil Analisis Tanaman".
// Script biasa (defer), dimuat setelah plant-result.js.
const $ = (id) => document.getElementById(id);
const root = document.documentElement;

/* ---------------- Tema ---------------- */
const themeBtn = $('theme-toggle');
const metaTheme = document.querySelector('meta[name="theme-color"]');

function applyTheme(theme, save) {
  root.setAttribute('data-theme', theme);
  if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#172554' : '#2563eb');
  if (themeBtn) {
    themeBtn.setAttribute('aria-pressed', String(theme === 'dark'));
    themeBtn.title = theme === 'dark' ? 'Ganti ke tema terang' : 'Ganti ke tema gelap';
  }
  if (save) { try { localStorage.setItem('theme', theme); } catch { /* abaikan */ } }
}

applyTheme(root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light', false);
themeBtn?.addEventListener('click', () => {
  applyTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true);
});

// Ikuti pengaturan sistem selama pengguna belum memilih sendiri.
try {
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    if (!localStorage.getItem('theme')) applyTheme(e.matches ? 'dark' : 'light', false);
  });
} catch { /* abaikan */ }

/* ---------------- Refresh hasil analisis ---------------- */
const refreshBtn = $('plant-refresh');
const result = $('plant-result');
const badge = $('plant-badge');
let initial = null;

// DOMContentLoaded dipicu setelah semua script defer selesai, jadi kondisi awal
// kartu (setelah plant-result.js menyiapkannya) bisa disimpan di sini.
document.addEventListener('DOMContentLoaded', () => {
  initial = {
    html: result ? result.innerHTML : '',
    badgeText: badge ? badge.textContent : '',
    badgeClass: badge ? badge.className : '',
  };
});

refreshBtn?.addEventListener('click', () => {
  refreshBtn.classList.remove('is-spinning');
  void refreshBtn.offsetWidth; // restart animasi
  refreshBtn.classList.add('is-spinning');

  // 1) app.js: hentikan kamera, hapus gambar, kosongkan daftar deteksi
  $('clear-preview')?.click();

  // 2) kartu hasil: pakai API plant-result.js bila ada, kalau tidak kembalikan ke kondisi awal
  const api = window.PlantResult;
  const resetFn = api && (api.reset || api.clear);
  if (typeof resetFn === 'function') {
    try { resetFn.call(api); } catch (e) { console.warn('PlantResult reset gagal:', e); }
  }
  if (initial && result) {
    result.innerHTML = initial.html;
    if (badge) { badge.textContent = initial.badgeText; badge.className = initial.badgeClass; }
  }
  setTimeout(() => refreshBtn.classList.remove('is-spinning'), 650);
});
})();
