import { YOLO, annotate } from "@ultralytics/yolo";

/**
 * Deteksi Kesehatan Daun Tomat — YOLO26n di browser
 * Kamera berjalan sebagai video live (kotak deteksi saja). Hasil analisis lengkap
 * (kondisi, saran, skor) hanya muncul lewat "Ambil foto" atau unggah gambar: satu foto = satu skor.
 */
const CONFIG = Object.freeze({
  defaultModelPath: "models/best (2).onnx",
  confidence: 0.3, // ambang kotak deteksi (live dan foto sama)
  diseasedMin: 0.5, // Diseased hanya menjadi hasil jika skornya minimal ini; mencegah daun sehat dianggap sakit
  facingMode: "environment",
  camera: { width: 1280, height: 960 },
  annotation: { lineWidth: 3, font: "600 14px Manrope, sans-serif", labels: true, keypoints: true },
});
const COLOR_BY_LABEL = { Healthy: "#16a34a", Diseased: "#dc2626" };
// Warna kotak deteksi: hijau = sehat, kuning = sakit.
const BOX_COLOR = { Healthy: "#16a34a", Diseased: "#eab308" };
const DEVICE_ORDER = ["auto", "wasm", "cpu"];

const $ = (id) => document.getElementById(id);
const el = {
  video: $("webcam"), image: $("image-preview"), canvas: $("overlay"), emptyState: $("empty-state"),
  statusIndicator: $("status-indicator"), statusText: $("status-text"),
  modelState: $("model-state"), deviceState: $("device-state"),
  previewMode: $("preview-mode"), previewHint: $("preview-hint-text"),
  startCamera: $("start-camera"), captureBtn: $("capture-btn"), stopCamera: $("stop-camera"),
  retakeBtn: $("retake-btn"), clearPreview: $("clear-preview"),
  chooseImage: $("choose-image"), imageFile: $("image-file"),
  detectionCount: $("detection-count"), inferenceTime: $("inference-time"),
  tileCamera: $("tile-camera"), infoCamera: $("info-camera"),
  tileStatus: $("tile-status"), infoStatus: $("info-status"), infoDetected: $("info-detected"),
  plantResult: $("plant-result"), plantBadge: $("plant-badge"), plantRefresh: $("plant-refresh"),
  themeToggle: $("theme-toggle"),
};
const missing = Object.entries(el).filter(([, n]) => !n).map(([k]) => k);
if (missing.length) console.error("Elemen tidak ditemukan di index.html:", missing.join(", "));

const state = {
  model: null, stream: null, cameraOn: false, busy: false, isLoading: false,
  imageUrl: null, activeSource: null, lastFrom: null, statusType: "idle",
  loopActive: false, frameRequest: 0, waitTimer: 0,
};

/* ---------- UI ---------- */
function h(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setStatus(message, type = "idle") {
  state.statusType = type;
  el.statusText.textContent = message;
  el.statusIndicator.className = "status-indicator";
  if (type === "ready" || type === "running") el.statusIndicator.classList.add("is-ready");
  if (type === "loading") el.statusIndicator.classList.add("is-loading");
  if (type === "error") el.statusIndicator.classList.add("is-error");
  renderTiles();
}

function setPreviewMode(label, live = false) {
  el.previewMode.replaceChildren(h("span"), document.createTextNode(` ${label}`));
  el.previewMode.classList.toggle("is-live", live);
}

function syncButtons() {
  const hasResult = state.activeSource === "image";
  el.startCamera.hidden = state.cameraOn || hasResult;
  el.captureBtn.hidden = !state.cameraOn;
  el.captureBtn.disabled = !state.model || state.busy;
  el.stopCamera.hidden = !state.cameraOn;
  el.retakeBtn.hidden = !(hasResult && state.lastFrom === "camera");
  el.chooseImage.disabled = state.busy;
  el.clearPreview.hidden = !(state.cameraOn || hasResult);
}

function renderTiles() {
  el.infoCamera.textContent = state.cameraOn ? "Aktif" : "Nonaktif";
  el.tileCamera.classList.toggle("is-off", !state.cameraOn);
  const t = state.statusType;
  const label = t === "error" ? "Error" : t === "loading" ? "Memproses" : state.cameraOn ? "Live" : t === "ready" ? "Siap" : "Menunggu";
  el.infoStatus.textContent = label;
  el.tileStatus.classList.toggle("is-error", label === "Error");
  el.tileStatus.classList.toggle("is-off", label === "Menunggu");
}

function showSource(type) {
  state.activeSource = type;
  el.video.classList.toggle("is-visible", type === "camera");
  el.image.classList.toggle("is-visible", type === "image");
  el.canvas.classList.toggle("is-visible", type !== null);
  el.emptyState.hidden = type !== null;
  if (type === null) { el.canvas.width = 0; el.canvas.height = 0; }
  syncButtons();
}

/* ---------- Label & hasil ---------- */
function normalizeLabel(name) {
  const raw = String(name ?? "").trim();
  const n = raw.toLowerCase();
  if (n.includes("diseas") || n.includes("unhealth") || n.includes("sick")) return "Diseased";
  if (n.includes("health")) return "Healthy";
  return raw || "Unknown";
}

function normalizeResults(results) {
  if (!Array.isArray(results?.boxes)) return;
  try {
    for (const box of results.boxes) {
      box.name = normalizeLabel(box.name);
      box.color = BOX_COLOR[box.name] || "#2563eb";
    }
  } catch { /* read-only */ }
}

function readDetections(results) {
  const boxes = Array.isArray(results?.boxes) ? results.boxes : [];
  return boxes.map((b) => ({ name: normalizeLabel(b.name), conf: Number(b.conf) || 0 })).sort((a, b) => b.conf - a.conf);
}

const PLANT_ADVICE = {
  Diseased: {
    subtitle: "Terindikasi sakit",
    condition: "Model menemukan tanda-tanda penyakit atau kerusakan pada daun tomat.",
    tips: [
      "Pisahkan atau buang daun yang tampak sakit agar tidak menular ke daun lain.",
      "Siram di pangkal tanaman pada pagi hari dan hindari membasahi daun.",
      "Jaga sirkulasi udara dan kurangi kelembapan di sekitar tanaman.",
      "Pantau perkembangannya; konsultasikan ke penyuluh pertanian untuk memastikan jenis penyakit dan cara pengendaliannya.",
    ],
  },
  Healthy: {
    subtitle: "Terlihat sehat",
    condition: "Daun tomat tampak sehat dan tidak menunjukkan tanda-tanda penyakit.",
    tips: [
      "Lanjutkan penyiraman teratur di pangkal tanaman, hindari membasahi daun.",
      "Periksa daun secara rutin, terutama setelah hujan atau saat cuaca lembap.",
      "Jaga jarak tanam dan sirkulasi udara agar daun tetap kering.",
    ],
  },
};

function setPlantBadge(text, tone = "") {
  el.plantBadge.textContent = text;
  el.plantBadge.className = `plant-badge${tone ? ` is-${tone}` : ""}`;
}

function classBar(label, conf, color) {
  const row = h("div", "plant-class-row");
  const bar = h("div", "bar");
  const fill = h("span");
  fill.style.width = `${Math.round(conf * 100)}%`;
  fill.style.setProperty("--bar", color);
  bar.append(fill);
  row.append(h("span", "", label), bar, h("b", "", `${Math.round(conf * 100)}%`));
  return row;
}

/* ---------- Indikator Development (Diagnostik Kosong / Terfilter) ---------- */
function devNotice(rawDets, shownDets) {
  if (shownDets.length > 0) return null;

  const box = h("div", "dev-empty-notice");
  Object.assign(box.style, {
    marginTop: "10px",
    padding: "10px 12px",
    borderRadius: "8px",
    fontSize: "12px",
    lineHeight: "1.5",
    border: "1px dashed #f59e0b",
    background: "rgba(245, 158, 11, 0.1)",
    color: "inherit",
  });

  if (!rawDets.length) {
    box.innerHTML = `<strong>[DEV INFO] Raw Output Kosong (<code>boxes: []</code>)</strong><br>
      Model tidak menemukan objek daun sama sekali pada ambang <code>conf >= ${CONFIG.confidence}</code>. Kemungkinan pencahayaan, jarak terlalu dekat (makro), atau komposisi di luar pola dataset.`;
  } else {
    const summary = rawDets.map((d) => `${d.name} (${Math.round(d.conf * 100)}%)`).join(", ");
    box.innerHTML = `<strong>[DEV INFO] Deteksi Ditahan Filter</strong><br>
      Model mengeluarkan kotak mentah: <code>${summary}</code>, tetapi disembunyikan karena di bawah ambang <code>diseasedMin (${CONFIG.diseasedMin * 100}%)</code>.`;
  }
  return box;
}

/* Keputusan: Diseased hanya jika skornya >= diseasedMin DAN lebih tinggi dari Healthy.
   Jika tidak, Healthy bila ada; bila tidak ada keduanya, "Tidak yakin". */
function decideVerdict(best) {
  const sickScore = best.Diseased ?? 0;
  const healthyScore = best.Healthy ?? 0;
  if (sickScore >= CONFIG.diseasedMin && sickScore > healthyScore) return "Diseased";
  if (healthyScore > 0) return "Healthy";
  return "Tidak yakin";
}

function renderPlant(dets, emptyMessage, rawDets = []) {
  if (!dets.length) {
    const nodes = [
      h("div", "plant-empty", emptyMessage || "Ambil foto atau unggah gambar daun tomat untuk melihat hasil analisis."),
    ];
    if (emptyMessage) {
      const notice = devNotice(rawDets, dets);
      if (notice) nodes.push(notice);
    }
    el.plantResult.replaceChildren(...nodes);
    setPlantBadge(emptyMessage ? "Tidak terdeteksi" : "Belum ada");
    return;
  }
  const best = {}, count = {};
  for (const d of dets) {
    best[d.name] = Math.max(best[d.name] ?? 0, d.conf);
    count[d.name] = (count[d.name] ?? 0) + 1;
  }
  const sick = count.Diseased ?? 0, healthy = count.Healthy ?? 0;
  const verdict = decideVerdict(best);

  if (verdict === "Tidak yakin") {
    el.plantResult.replaceChildren(
      h("div", "plant-empty", "Model belum yakin dengan hasil ini. Coba foto ulang dengan daun lebih dekat dan cahaya merata."),
      h("p", "plant-disclaimer", "Hasil ini perkiraan dari model AI, bukan diagnosis ahli."));
    setPlantBadge("Tidak yakin");
    return;
  }

  const tone = verdict === "Diseased" ? "sick" : "healthy";
  const advice = PLANT_ADVICE[verdict];
  const verdictConf = best[verdict];

  const hero = h("div", `plant-hero tone-${tone}`);
  const left = h("div");
  left.append(h("small", "", "Tomat"), h("h3", "", verdict), h("span", "plant-sub", advice.subtitle));
  const conf = h("div", "plant-conf");
  const head = h("div", "plant-conf-head");
  head.append(h("span", "", "Tingkat keyakinan"), h("b", "", `${Math.round(verdictConf * 100)}%`));
  const bar = h("div", "bar");
  const fill = h("span");
  fill.style.width = `${Math.round(verdictConf * 100)}%`;
  bar.append(fill);
  conf.append(head, bar);
  hero.append(left, conf);

  const grid = h("div", "plant-grid");
  const total = sick + healthy;
  const countText = total > 1 ? ` (${sick} Diseased, ${healthy} Healthy dari ${total} deteksi)` : "";
  const noteA = h("div", "plant-note");
  noteA.append(h("h4", "", "Kondisi"), h("p", "", advice.condition + countText));
  const noteB = h("div", "plant-note");
  noteB.append(h("h4", "", "Saran perawatan"));
  const ul = h("ul");
  for (const tip of advice.tips) ul.append(h("li", "", tip));
  noteB.append(ul);
  grid.append(noteA, noteB);

  const classes = h("div", "plant-classes");
  classes.append(h("h4", "", "Confidence per kelas"),
    classBar("Healthy", best.Healthy ?? 0, COLOR_BY_LABEL.Healthy),
    classBar("Diseased", best.Diseased ?? 0, COLOR_BY_LABEL.Diseased));

  const disclaimer = h("p", "plant-disclaimer",
    "Hasil ini perkiraan dari model AI yang hanya membedakan Healthy dan Diseased, bukan diagnosis ahli. Untuk kasus serius, konsultasikan dengan penyuluh pertanian.");
  el.plantResult.replaceChildren(hero, grid, classes, disclaimer);
  setPlantBadge(advice.subtitle, tone);
}

function clearResult() {
  el.detectionCount.textContent = "—";
  el.inferenceTime.textContent = "—";
  el.infoDetected.textContent = "—";
  renderPlant([]);
}

/* ---------- Model ---------- */
async function fetchModelFile(url, onProgress) {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(`file model tidak ditemukan (HTTP ${response.status}) di ${url}`);
  if ((response.headers.get("content-type") || "").includes("text/html")) throw new Error(`server mengembalikan halaman HTML, bukan file ONNX (${url})`);
  const total = Number(response.headers.get("content-length")) || 0;
  let blob;
  if (response.body && total) {
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      onProgress?.(received / total);
    }
    blob = new Blob(chunks);
  } else blob = await response.blob();
  if (blob.size < 1024) throw new Error("file model terlalu kecil atau tidak valid");
  const name = decodeURIComponent(url.split("/").pop().split("?")[0]) || "model.onnx";
  return new File([blob], name, { type: "application/octet-stream" });
}

async function loadModel() {
  if (state.isLoading) return;
  state.isLoading = true;
  el.modelState.textContent = "MEMUAT MODEL";
  setStatus("Memuat model dan menyiapkan runtime browser…", "loading");
  try {
    const url = new URL(encodeURI(CONFIG.defaultModelPath), document.baseURI).href;
    const source = await fetchModelFile(url, (p) => setStatus(`Mengunduh model… ${Math.round(p * 100)}%`, "loading"));
    setStatus("Menyiapkan runtime ONNX (pertama kali bisa beberapa detik)…", "loading");
    let loaded = null, lastError = null;
    for (const device of DEVICE_ORDER) {
      try { loaded = await YOLO.load(source, { device }); break; }
      catch (err) { lastError = err; console.warn(`YOLO.load gagal dengan device "${device}":`, err); }
    }
    if (!loaded) throw lastError || new Error("runtime ONNX gagal dijalankan");
    state.model = loaded;
    el.modelState.textContent = "MODEL SIAP";
    el.deviceState.textContent = `DEVICE ${String(loaded.device || "auto").toUpperCase()}`;
    setStatus(state.cameraOn ? "Model siap. Deteksi live berjalan. Tekan Ambil foto untuk hasil analisis." : "Model siap. Nyalakan kamera atau unggah gambar.", state.cameraOn ? "running" : "ready");
    el.previewHint.textContent = "Model termuat. Nyalakan kamera atau unggah gambar untuk memulai.";
    if (state.cameraOn) runCameraLoop();
  } catch (error) {
    console.error("Gagal memuat model:", error);
    state.model = null;
    el.modelState.textContent = "MODEL ERROR";
    setStatus(`Gagal memuat model: ${error?.message || "kesalahan tidak diketahui"}. Pastikan file ada di ${CONFIG.defaultModelPath}.`, "error");
  } finally {
    state.isLoading = false;
    syncButtons();
  }
}

/* ---------- Analisis satu foto ---------- */
function setImageSource(url) {
  if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
  state.imageUrl = url;
}

/* Kotak yang ditampilkan dan dihitung harus sama dengan yang dipakai panel hasil. */
function visibleResults(results) {
  const boxes = Array.isArray(results?.boxes) ? results.boxes : [];
  const kept = boxes.filter((b) => normalizeLabel(b.name) !== "Diseased" || Number(b.conf) >= CONFIG.diseasedMin);
  return { ...results, boxes: kept };
}

async function analyze(image) {
  if (!state.model) { setStatus("Foto siap. Menunggu model selesai dimuat.", "ready"); return; }
  state.busy = true;
  syncButtons();
  try {
    setStatus("Menganalisis foto…", "loading");
    const frame = document.createElement("canvas");
    frame.width = image.naturalWidth || image.width;
    frame.height = image.naturalHeight || image.height;
    frame.getContext("2d").drawImage(image, 0, 0);
    const results = await state.model.predict(frame, { conf: CONFIG.confidence });
    normalizeResults(results);
    const shown = visibleResults(results);
    await annotate(el.canvas, frame, shown, CONFIG.annotation);

    const rawDets = readDetections(results);
    const dets = readDetections(shown);
    console.log("Deteksi foto (shown):", dets, "Raw:", rawDets);

    const ms = results?.speed?.inference;
    el.detectionCount.textContent = String(dets.length);
    el.inferenceTime.textContent = Number.isFinite(ms) ? ms.toFixed(1) : "—";
    el.infoDetected.textContent = dets.length ? "Ya" : rawDets.length ? "Terfilter" : "Kosong (0)";

    renderPlant(
      dets,
      dets.length ? "" : "Tidak ada daun terdeteksi. Coba foto ulang dengan daun lebih dekat dan cahaya cukup.",
      rawDets
    );

    if (!dets.length) {
      setStatus(
        rawDets.length
          ? `Analisis selesai: ${rawDets.length} deteksi mentah ditahan oleh filter.`
          : "Analisis selesai: model tidak mendeteksi objek apapun (array kosong).",
        "error"
      );
    } else {
      setStatus("Analisis selesai.", "ready");
    }
  } catch (error) {
    console.error("Analisis gagal:", error);
    setStatus(`Analisis gagal: ${error?.message || "kesalahan tidak diketahui"}`, "error");
    clearResult();
  } finally {
    state.busy = false;
    syncButtons();
  }
}

// Tampilkan gambar (hasil jepretan atau unggahan) lalu analisis sekali.
function loadAndAnalyze(url, from, label) {
  setImageSource(url);
  state.lastFrom = from;
  clearResult();
  setStatus("Memuat foto…", "loading");
  setPreviewMode("HASIL FOTO");
  el.previewHint.textContent = label;
  const image = new Image();
  image.decoding = "async";
  image.onload = async () => {
    el.image.src = url;
    showSource("image");
    await analyze(image);
  };
  image.onerror = () => setStatus("Gambar tidak dapat dibaca oleh browser ini.", "error");
  image.src = url;
}

/* ---------- Kamera ---------- */
function stopCamera() {
  state.cameraOn = false;
  if (state.frameRequest) cancelAnimationFrame(state.frameRequest);
  state.frameRequest = 0;
  clearTimeout(state.waitTimer);
  if (state.stream) { for (const t of state.stream.getTracks()) t.stop(); state.stream = null; }
  el.video.pause();
  el.video.srcObject = null;
  if (state.activeSource === "camera") { showSource(null); setPreviewMode("STANDBY"); }
  syncButtons();
  renderTiles();
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus("Kamera tidak tersedia. Buka lewat http://localhost atau HTTPS (bukan file:// atau IP jaringan).", "error");
    return;
  }
  stopCamera();
  setImageSource(null);
  el.image.removeAttribute("src");
  clearResult();
  try {
    setStatus("Meminta izin kamera…", "loading");
    state.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: CONFIG.facingMode },
        width: { ideal: CONFIG.camera.width },
        height: { ideal: CONFIG.camera.height },
        aspectRatio: { ideal: CONFIG.camera.width / CONFIG.camera.height },
      },
    });
    el.video.srcObject = state.stream;
    await el.video.play();
    state.cameraOn = true;
    showSource("camera");
    el.previewHint.textContent = "Kotak live hanya panduan. Tekan Ambil foto untuk hasil analisis.";
    setPreviewMode("KAMERA LIVE", true);
    setStatus(state.model ? "Kamera aktif. Deteksi live berjalan. Tekan Ambil foto untuk hasil analisis." : "Kamera aktif. Menunggu model selesai dimuat.", "running");
    runCameraLoop();
  } catch (error) {
    console.error("Gagal menyalakan kamera:", error);
    stopCamera();
    const reasons = {
      NotAllowedError: "Izin kamera ditolak. Klik ikon kamera/gembok di address bar lalu izinkan.",
      NotFoundError: "Kamera tidak ditemukan di perangkat ini.",
      NotReadableError: "Kamera sedang dipakai aplikasi lain (Zoom/Meet/tab lain). Tutup dulu lalu coba lagi.",
      OverconstrainedError: "Kamera tidak mendukung pengaturan yang diminta.",
    };
    setStatus(reasons[error?.name] || `Tidak bisa menyalakan kamera: ${error?.message || "kesalahan tidak diketahui"}`, "error");
    setPreviewMode("KAMERA ERROR");
  }
}

// Deteksi live: hanya menggambar kotak. Hasil analisis lengkap tidak diperbarui di sini.
async function runCameraLoop() {
  if (!state.cameraOn || state.loopActive) return;
  if (!state.model) { state.waitTimer = setTimeout(runCameraLoop, 300); return; }
  state.loopActive = true;
  let failed = false;
  try {
    const results = await state.model.predict(el.video, { conf: CONFIG.confidence });
    if (state.cameraOn) {
      normalizeResults(results);
      const shown = visibleResults(results);
      await annotate(el.canvas, el.video, shown, CONFIG.annotation);
      const ms = results?.speed?.inference;
      el.detectionCount.textContent = String(readDetections(shown).length);
      el.inferenceTime.textContent = Number.isFinite(ms) ? ms.toFixed(1) : "—";
    }
  } catch (error) {
    failed = true;
    console.error("Deteksi live gagal:", error);
    stopCamera();
    setStatus(`Deteksi live berhenti: ${error?.message || "kesalahan tidak diketahui"}`, "error");
  } finally {
    state.loopActive = false;
  }
  // Jeda ~80ms antar frame agar perangkat tidak cepat panas.
  if (!failed && state.cameraOn) state.waitTimer = setTimeout(runCameraLoop, 80);
}

function capturePhoto() {
  if (!state.cameraOn || !state.model || state.busy) return;
  const w = el.video.videoWidth, hgt = el.video.videoHeight;
  if (!w || !hgt) { setStatus("Kamera belum siap. Tunggu sebentar lalu coba lagi.", "error"); return; }
  const snap = document.createElement("canvas");
  snap.width = w;
  snap.height = hgt;
  snap.getContext("2d").drawImage(el.video, 0, 0, w, hgt);
  stopCamera();
  snap.toBlob((blob) => {
    if (!blob) { setStatus("Gagal mengambil foto. Coba lagi.", "error"); return; }
    loadAndAnalyze(URL.createObjectURL(blob), "camera", "Foto dari kamera. Tekan Foto ulang untuk mengambil lagi.");
  }, "image/jpeg", 0.92);
}

// Perkecil gambar unggahan (sisi terpanjang maks 1280px) dan ratakan transparansi
// di atas abu-abu gelap (#404040) agar tidak ada artefak resize dan false positive.
const MAX_IMAGE_SIDE = 1280;
const NEUTRAL_BG = "#404040";

async function prepareImage(file) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale);
    const hgt = Math.round(bmp.height * scale);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = hgt;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = NEUTRAL_BG;
    ctx.fillRect(0, 0, w, hgt);
    ctx.drawImage(bmp, 0, 0, w, hgt);
    bmp.close?.();

    // Ubah piksel putih terang (R, G, B > 240) menjadi abu-abu gelap (64, 64, 64)
    // agar latar menyerupai studio pada dataset training.
    const pixels = ctx.getImageData(0, 0, w, hgt);
    const data = pixels.data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240) {
        data[i] = 64;
        data[i + 1] = 64;
        data[i + 2] = 64;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.92));
    if (blob) return URL.createObjectURL(blob);
  } catch (error) { console.warn("Gagal menyiapkan gambar, memakai file asli:", error); }
  return URL.createObjectURL(file);
}

async function analyzeFile(file) {
  if (!file) return;
  if (!file.type.startsWith("image/")) { setStatus("Pilih file gambar yang didukung.", "error"); return; }
  stopCamera();
  loadAndAnalyze(await prepareImage(file), "file", `Gambar lokal: ${file.name}`);
}

function clearAll() {
  stopCamera();
  setImageSource(null);
  state.lastFrom = null;
  el.image.removeAttribute("src");
  showSource(null);
  setPreviewMode("STANDBY");
  el.previewHint.textContent = state.model ? "Model termuat. Nyalakan kamera atau unggah gambar untuk memulai." : "Media Anda hanya diproses di sesi browser ini.";
  clearResult();
  setStatus(state.model ? "Model siap. Menunggu input." : "Menunggu inisialisasi model", state.model ? "ready" : "idle");
}

/* ---------- Tema ---------- */
const metaThemeColor = document.querySelector('meta[name="theme-color"]');
function applyTheme(theme, save) {
  document.documentElement.setAttribute("data-theme", theme);
  metaThemeColor?.setAttribute("content", theme === "dark" ? "#0e1812" : "#1d8a4b");
  el.themeToggle.setAttribute("aria-pressed", String(theme === "dark"));
  el.themeToggle.title = theme === "dark" ? "Ganti ke tema terang" : "Ganti ke tema gelap";
  if (save) { try { localStorage.setItem("theme", theme); } catch { /* abaikan */ } }
}

/* ---------- Event & inisialisasi ---------- */
el.startCamera.addEventListener("click", startCamera);
el.captureBtn.addEventListener("click", capturePhoto);
el.retakeBtn.addEventListener("click", startCamera);
el.stopCamera.addEventListener("click", () => {
  stopCamera();
  setStatus("Kamera dihentikan. Model tetap termuat.", state.model ? "ready" : "idle");
  el.previewHint.textContent = "Kamera mati. Model siap untuk input berikutnya.";
});
el.clearPreview.addEventListener("click", clearAll);
el.plantRefresh.addEventListener("click", () => {
  el.plantRefresh.classList.remove("is-spinning");
  void el.plantRefresh.offsetWidth;
  el.plantRefresh.classList.add("is-spinning");
  clearAll();
});
el.chooseImage.addEventListener("click", () => el.imageFile.click());
el.imageFile.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (file) analyzeFile(file);
  e.target.value = "";
});
el.themeToggle.addEventListener("click", () => {
  applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark", true);
});
try {
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
    if (!localStorage.getItem("theme")) applyTheme(e.matches ? "dark" : "light", false);
  });
} catch { /* abaikan */ }

// Matikan kamera otomatis saat halaman ditutup atau dimuat ulang.
window.addEventListener("beforeunload", () => stopCamera());

applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light", false);
setPreviewMode("STANDBY");
clearResult();
syncButtons();
renderTiles();
window.__appReady = true;
loadModel();
