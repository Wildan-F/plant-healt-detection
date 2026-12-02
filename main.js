import { YOLO, annotate } from "@ultralytics/yolo";

/**
 * Deteksi Kesehatan Daun Tomat — YOLO26n di browser
 * -------------------------------------------------
 * Satu halaman, tanpa backend. Model dimuat dari folder ./models/
 * (path relatif agar tetap jalan di GitHub Pages: /<repository>/).
 */

/* =====================================================================
   1. KONFIGURASI
   ===================================================================== */
const CONFIG = Object.freeze({
  // Path model (relatif). Spasi & tanda kurung di nama file di-encode otomatis.
  defaultModelPath: "models/best (2).onnx",
  defaultConfidence: 0.5,
  facingMode: "environment", // kamera belakang (di laptop otomatis memakai kamera yang ada)
  camera: { width: 640, height: 480 }, // 4:3, cocok dengan kotak pratinjau
  annotation: {
    lineWidth: 2,
    font: "600 14px Manrope, sans-serif",
    labels: true,
    keypoints: true,
  },
});

// Label kelas dari data pelatihan: "Healthy" dan "Diseased".
const COLOR_BY_LABEL = { Healthy: "#16a34a", Diseased: "#dc2626" };
const FALLBACK_COLORS = ["#2563eb", "#d97706", "#9333ea", "#0891b2", "#db2777", "#65a30d"];

const DEVICE_ORDER = ["auto", "wasm", "cpu"]; // WebGPU bila ada, lalu fallback WASM/CPU

/* =====================================================================
   2. ELEMEN & STATE
   ===================================================================== */
const $ = (id) => document.getElementById(id);

const el = {
  video: $("webcam"),
  image: $("image-preview"),
  canvas: $("overlay"),
  emptyState: $("empty-state"),
  statusIndicator: $("status-indicator"),
  statusText: $("status-text"),
  modelState: $("model-state"),
  deviceState: $("device-state"),
  previewMode: $("preview-mode"),
  previewHint: $("preview-hint-text"),
  startCamera: $("start-camera"),
  stopCamera: $("stop-camera"),
  pauseBtn: $("pause-btn"),
  chooseImage: $("choose-image"),
  imageFile: $("image-file"),
  clearPreview: $("clear-preview"),
  confidence: $("confidence"),
  confidenceValue: $("confidence-value"),
  chipConfidence: $("chip-confidence"),
  fpsValue: $("fps-value"),
  detectionCount: $("detection-count"),
  detectionBadge: $("detection-badge"),
  inferenceTime: $("inference-time"),
  metricClasses: $("metric-classes"),
  detectionList: $("detection-list"),
  summaryList: $("summary-list"),
  tileCamera: $("tile-camera"),
  infoCamera: $("info-camera"),
  infoModel: $("info-model"),
  infoClasses: $("info-classes"),
  tileStatus: $("tile-status"),
  infoStatus: $("info-status"),
  plantResult: $("plant-result"),
  plantBadge: $("plant-badge"),
  plantRefresh: $("plant-refresh"),
  themeToggle: $("theme-toggle"),
};

// Bantu audit: beri tahu jika ada id di index.html yang tidak ditemukan.
const missing = Object.entries(el).filter(([, node]) => !node).map(([key]) => key);
if (missing.length) console.error("Elemen tidak ditemukan di index.html:", missing.join(", "));

const state = {
  model: null,
  stream: null,
  running: false,
  paused: false,
  loopActive: false,
  waitTimer: 0,
  frameRequest: 0,
  imageUrl: null,
  lastImage: null,
  imageBusy: false,
  activeSource: null,
  lastFrameAt: 0,
  isLoading: false,
  statusType: "idle",
  plantSig: "",
};

/* =====================================================================
   3. HELPER UI
   ===================================================================== */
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

function setPauseUI(paused) {
  el.pauseBtn.textContent = paused ? "Lanjut" : "Pause";
  el.pauseBtn.classList.toggle("is-paused", paused);
}

// Tile "Kamera" dan "Status" di panel Info Deteksi.
function renderTiles() {
  const camOn = state.running;
  el.infoCamera.textContent = camOn ? "Aktif" : "Nonaktif";
  el.tileCamera.classList.toggle("is-off", !camOn);

  const type = state.statusType;
  let label = "Menunggu";
  if (type === "error") label = "Error";
  else if (type === "loading") label = "Memuat";
  else if (camOn && state.paused) label = "Dijeda";
  else if (camOn) label = "Berjalan";
  else if (type === "ready") label = "Siap";

  el.infoStatus.textContent = label;
  el.tileStatus.classList.toggle("is-error", label === "Error");
  el.tileStatus.classList.toggle("is-off", label === "Menunggu");
}

function showSource(sourceType) {
  state.activeSource = sourceType;
  el.video.classList.toggle("is-visible", sourceType === "camera");
  el.image.classList.toggle("is-visible", sourceType === "image");
  el.canvas.classList.toggle("is-visible", sourceType !== null);
  el.emptyState.hidden = sourceType !== null;
  if (sourceType === null) {
    el.canvas.width = 0;
    el.canvas.height = 0;
  }
}

/* =====================================================================
   4. LABEL & DAFTAR DETEKSI
   ===================================================================== */
// Samakan nama kelas dari model menjadi "Healthy" / "Diseased".
function normalizeLabel(name) {
  const raw = String(name ?? "").trim();
  const n = raw.toLowerCase();
  if (n.includes("diseas") || n.includes("unhealth") || n.includes("sick")) return "Diseased";
  if (n.includes("health")) return "Healthy";
  return raw || "Unknown";
}

function colorFor(name) {
  if (COLOR_BY_LABEL[name]) return COLOR_BY_LABEL[name];
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length];
}

// Ganti nama kelas pada hasil sebelum digambar oleh annotate().
function normalizeResults(results) {
  if (!Array.isArray(results?.boxes)) return;
  try {
    for (const box of results.boxes) box.name = normalizeLabel(box.name);
  } catch { /* hasil read-only: biarkan nama asli */ }
}

function readDetections(results) {
  const boxes = Array.isArray(results?.boxes) ? results.boxes : [];
  return boxes
    .map((box) => {
      const name = normalizeLabel(box.name);
      return {
        name,
        cls: box.cls,
        conf: Number(box.conf) || 0,
        color: typeof box.color === "string" ? box.color : colorFor(name),
      };
    })
    .sort((a, b) => b.conf - a.conf);
}

function listMessage(message) {
  const empty = h("div", "list-empty");
  empty.append(h("span", "list-empty-icon", "⌁"), h("span", "", message));
  return empty;
}

function buildRow({ name, cls, conf, color }) {
  const row = h("div", "detection-item");
  const swatch = h("span", "detection-swatch");
  swatch.style.setProperty("--swatch", color);

  const info = h("div", "detection-info");
  info.append(h("span", "detection-name", name), h("span", "detection-meta", `KELAS ${cls ?? "—"}`));

  row.append(swatch, info, h("span", "detection-score", `${(conf * 100).toFixed(1)}%`));
  return row;
}

function renderSummary(dets) {
  const counts = new Map();
  for (const d of dets) {
    const entry = counts.get(d.name) || { qty: 0, color: colorFor(d.name) };
    entry.qty += 1;
    counts.set(d.name, entry);
  }

  if (!counts.size) {
    el.summaryList.replaceChildren(h("div", "summary-empty", "Belum ada objek terdeteksi."));
  } else {
    const rows = [...counts]
      .sort((a, b) => b[1].qty - a[1].qty)
      .map(([name, { qty, color }]) => {
        const row = h("div", "summary-item");
        row.style.setProperty("--c", color);
        row.append(h("span", "name", name), h("span", "qty", String(qty)));
        return row;
      });
    el.summaryList.replaceChildren(...rows);
  }

  el.infoClasses.textContent = `${counts.size} kelas`;
  el.metricClasses.textContent = counts.size ? String(counts.size) : "—";
}

function clearDetections(message = "Prediksi akan muncul di sini.") {
  el.detectionCount.textContent = "—";
  el.detectionBadge.textContent = "0";
  el.inferenceTime.textContent = "—";
  el.fpsValue.textContent = "—";
  el.detectionList.replaceChildren(listMessage(message));
  renderSummary([]);
  renderPlant([]);
}

function updateDetections(results, frameTime = null) {
  const dets = readDetections(results);

  el.detectionCount.textContent = String(dets.length);
  el.detectionBadge.textContent = String(dets.length);

  const inference = results?.speed?.inference;
  el.inferenceTime.textContent = Number.isFinite(inference) ? inference.toFixed(1) : "—";

  if (frameTime !== null && state.lastFrameAt > 0) {
    const elapsed = frameTime - state.lastFrameAt;
    if (elapsed > 0) el.fpsValue.textContent = (1000 / elapsed).toFixed(1);
  }
  if (frameTime !== null) state.lastFrameAt = frameTime;

  if (dets.length) {
    el.detectionList.replaceChildren(...dets.map(buildRow));
  } else {
    el.detectionList.replaceChildren(listMessage("Tidak ada prediksi di atas ambang confidence saat ini."));
  }
  renderSummary(dets);
  renderPlant(dets);
}

function currentPredictionOptions() {
  return { conf: Number(el.confidence.value) };
}

/* =====================================================================
   5. HASIL ANALISIS TANAMAN (Healthy / Diseased)
   ===================================================================== */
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

function plantEmpty() {
  return h("div", "plant-empty", "Arahkan kamera ke daun tomat atau pilih gambar untuk melihat hasil analisis.");
}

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

function renderPlant(dets) {
  if (!dets.length) {
    if (state.plantSig === "empty") return;
    state.plantSig = "empty";
    el.plantResult.replaceChildren(plantEmpty());
    setPlantBadge("Belum ada");
    return;
  }

  // Confidence tertinggi per kelas + jumlah deteksi per kelas
  const best = {};
  const count = {};
  for (const d of dets) {
    best[d.name] = Math.max(best[d.name] ?? 0, d.conf);
    count[d.name] = (count[d.name] ?? 0) + 1;
  }
  const sick = count.Diseased ?? 0;
  const healthy = count.Healthy ?? 0;

  // Satu daun sakit saja sudah membuat hasil keseluruhan "Diseased".
  const verdict = sick > 0 ? "Diseased" : healthy > 0 ? "Healthy" : dets[0].name;
  const tone = verdict === "Diseased" ? "sick" : verdict === "Healthy" ? "healthy" : "neutral";
  const advice = PLANT_ADVICE[verdict];
  const verdictConf = best[verdict] ?? dets[0].conf;

  const sig = [verdict, Math.round(verdictConf * 100), sick, healthy, Math.round((best.Healthy ?? 0) * 100), Math.round((best.Diseased ?? 0) * 100)].join("|");
  if (sig === state.plantSig) return;
  state.plantSig = sig;

  // Hero
  const hero = h("div", `plant-hero tone-${tone}`);
  const left = h("div");
  left.append(
    h("small", "", "Tomat"),
    h("h3", "", verdict),
    h("span", "plant-sub", advice ? advice.subtitle : `${dets.length} deteksi`),
  );
  const conf = h("div", "plant-conf");
  const confHead = h("div", "plant-conf-head");
  confHead.append(h("span", "", "Tingkat keyakinan"), h("b", "", `${Math.round(verdictConf * 100)}%`));
  const bar = h("div", "bar");
  const fill = h("span");
  fill.style.width = `${Math.round(verdictConf * 100)}%`;
  bar.append(fill);
  conf.append(confHead, bar);
  hero.append(left, conf);

  // Catatan & saran
  const grid = h("div", "plant-grid");
  const noteA = h("div", "plant-note");
  const total = sick + healthy;
  const countText = total > 1 ? ` (${sick} Diseased, ${healthy} Healthy dari ${total} deteksi)` : "";
  noteA.append(h("h4", "", "Kondisi"), h("p", "", (advice ? advice.condition : `Terdeteksi kelas ${verdict}.`) + countText));
  const noteB = h("div", "plant-note");
  noteB.append(h("h4", "", "Saran perawatan"));
  if (advice) {
    const ul = h("ul");
    for (const tip of advice.tips) ul.append(h("li", "", tip));
    noteB.append(ul);
  } else {
    noteB.append(h("p", "", "Belum ada saran untuk kelas ini."));
  }
  grid.append(noteA, noteB);

  // Confidence per kelas
  const classes = h("div", "plant-classes");
  classes.append(
    h("h4", "", "Confidence per kelas"),
    classBar("Healthy", best.Healthy ?? 0, COLOR_BY_LABEL.Healthy),
    classBar("Diseased", best.Diseased ?? 0, COLOR_BY_LABEL.Diseased),
  );

  const disclaimer = h(
    "p",
    "plant-disclaimer",
    "Hasil ini perkiraan dari model AI yang hanya membedakan Healthy dan Diseased, bukan diagnosis ahli. Untuk kasus serius, konsultasikan dengan penyuluh pertanian.",
  );

  el.plantResult.replaceChildren(hero, grid, classes, disclaimer);
  setPlantBadge(advice ? advice.subtitle : "Terdeteksi", tone === "neutral" ? "" : tone);
}

/* =====================================================================
   6. MODEL
   ===================================================================== */
async function fetchModelFile(url, onProgress) {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(`file model tidak ditemukan (HTTP ${response.status}) di ${url}`);
  const type = response.headers.get("content-type") || "";
  if (type.includes("text/html")) throw new Error(`server mengembalikan halaman HTML, bukan file ONNX (${url})`);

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
  } else {
    blob = await response.blob();
  }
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
    let loaded = null;
    let lastError = null;
    for (const device of DEVICE_ORDER) {
      try {
        loaded = await YOLO.load(source, { device });
        break;
      } catch (err) {
        lastError = err;
        console.warn(`YOLO.load gagal dengan device "${device}":`, err);
      }
    }
    if (!loaded) throw lastError || new Error("runtime ONNX gagal dijalankan");
    state.model = loaded;

    el.modelState.textContent = "MODEL SIAP";
    el.deviceState.textContent = `DEVICE ${String(loaded.device || "auto").toUpperCase()}`;
    el.infoModel.textContent = source.name.replace(/\.onnx$/i, "");
    setStatus(
      state.running ? "Model siap. Deteksi dimulai pada kamera." : "Model siap. Mulai kamera atau uji sebuah gambar.",
      state.running ? "running" : "ready",
    );
    el.previewHint.textContent = "Model termuat. Pilih kamera atau gambar untuk memulai.";
    if (state.activeSource === "image" && state.lastImage) runImageInference();
  } catch (error) {
    console.error("Gagal memuat model:", error);
    state.model = null;
    el.modelState.textContent = "MODEL ERROR";
    setStatus(
      `Gagal memuat model: ${error?.message || "kesalahan tidak diketahui"}. ` +
      `Pastikan file ada di ${CONFIG.defaultModelPath}.`,
      "error",
    );
  } finally {
    state.isLoading = false;
  }
}

/* =====================================================================
   7. KAMERA
   ===================================================================== */
function stopCamera({ keepPreview = false } = {}) {
  state.running = false;
  state.paused = false;
  if (state.frameRequest) cancelAnimationFrame(state.frameRequest);
  state.frameRequest = 0;
  clearTimeout(state.waitTimer);

  if (state.stream) {
    for (const track of state.stream.getTracks()) track.stop();
    state.stream = null;
  }
  el.video.pause();
  el.video.srcObject = null;
  el.stopCamera.disabled = true;
  el.pauseBtn.disabled = true;
  el.startCamera.disabled = false;
  setPauseUI(false);

  if (!keepPreview && state.activeSource === "camera") {
    showSource(null);
    setPreviewMode("STANDBY");
  }
  renderTiles();
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus("Kamera tidak tersedia. Buka lewat http://localhost atau HTTPS (bukan file:// atau IP jaringan).", "error");
    return;
  }

  stopCamera({ keepPreview: true });
  state.lastImage = null;
  if (state.imageUrl) {
    URL.revokeObjectURL(state.imageUrl);
    state.imageUrl = null;
  }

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
    showSource("camera");
    state.running = true;
    state.paused = false;
    state.lastFrameAt = 0;
    el.stopCamera.disabled = false;
    el.pauseBtn.disabled = false;
    el.startCamera.disabled = true;
    el.previewHint.textContent = "Frame kamera diproses secara lokal di browser ini.";
    setPreviewMode("KAMERA LIVE", true);
    setStatus(
      state.model ? "Kamera aktif. Menjalankan inferensi…" : "Kamera aktif. Menunggu model selesai dimuat.",
      "running",
    );
    clearDetections(state.model ? "Menunggu prediksi pertama…" : "Menunggu model selesai dimuat.");
    runCameraLoop();
  } catch (error) {
    console.error("Gagal menyalakan kamera:", error);
    stopCamera({ keepPreview: true });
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

async function runCameraLoop() {
  if (!state.running || state.paused || state.loopActive) return;
  if (!state.model) { // kamera sudah jalan, tunggu model selesai dimuat
    state.waitTimer = setTimeout(runCameraLoop, 300);
    return;
  }
  state.loopActive = true;
  let failed = false;

  try {
    const results = await state.model.predict(el.video, currentPredictionOptions());
    if (state.running) {
      normalizeResults(results);
      await annotate(el.canvas, el.video, results, CONFIG.annotation);
      updateDetections(results, performance.now());
    }
  } catch (error) {
    failed = true;
    console.error("Inferensi frame gagal:", error);
    stopCamera();
    setStatus(`Inferensi berhenti: ${error?.message || "kesalahan tidak diketahui"}`, "error");
  } finally {
    state.loopActive = false;
  }

  if (!failed && state.running && !state.paused) {
    state.frameRequest = requestAnimationFrame(runCameraLoop);
  }
}

async function togglePause() {
  if (!state.running) return;

  if (!state.paused) {
    state.paused = true;
    if (state.frameRequest) cancelAnimationFrame(state.frameRequest);
    state.frameRequest = 0;
    clearTimeout(state.waitTimer);
    el.video.pause();
    setPauseUI(true);
    setPreviewMode("DIJEDA");
    setStatus("Deteksi dijeda. Tekan Lanjut untuk meneruskan.", "ready");
  } else {
    state.paused = false;
    state.lastFrameAt = 0;
    setPauseUI(false);
    try { await el.video.play(); } catch { /* abaikan */ }
    setPreviewMode("KAMERA LIVE", true);
    setStatus("Kamera aktif. Menjalankan inferensi…", "running");
    runCameraLoop();
  }
}

/* =====================================================================
   8. GAMBAR
   ===================================================================== */
async function runImageInference() {
  const image = state.lastImage;
  if (!image || state.imageBusy) return;
  if (!state.model) {
    setStatus("Gambar ditampilkan. Menunggu model selesai dimuat.", "ready");
    clearDetections("Menunggu model selesai dimuat.");
    return;
  }
  state.imageBusy = true;
  try {
    setStatus("Menganalisis gambar…", "loading");
    const results = await state.model.predict(image, currentPredictionOptions());
    normalizeResults(results);
    await annotate(el.canvas, image, results, CONFIG.annotation);
    updateDetections(results);
    setStatus("Analisis gambar selesai. Geser slider confidence untuk menganalisis ulang.", "ready");
  } catch (error) {
    console.error("Inferensi gambar gagal:", error);
    setStatus(`Inferensi gambar gagal: ${error?.message || "kesalahan tidak diketahui"}`, "error");
    clearDetections("Inferensi gambar gagal.");
  } finally {
    state.imageBusy = false;
  }
}

function analyzeImage(file) {
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    setStatus("Pilih file gambar yang didukung.", "error");
    return;
  }

  stopCamera({ keepPreview: true });
  if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
  state.imageUrl = URL.createObjectURL(file);
  state.lastImage = null;
  clearDetections(state.model ? "Menganalisis gambar…" : "Menunggu model selesai dimuat.");
  setStatus("Memuat gambar…", "loading");
  setPreviewMode("UJI GAMBAR");
  el.previewHint.textContent = `Gambar lokal: ${file.name}`;

  const image = new Image();
  image.decoding = "async";
  image.onload = async () => {
    el.image.src = state.imageUrl;
    showSource("image");
    state.lastImage = image;
    await runImageInference();
  };
  image.onerror = () => setStatus("Gambar tidak dapat dibaca oleh browser ini.", "error");
  image.src = state.imageUrl;
}

// Reset total: hentikan kamera, hapus gambar, kosongkan semua hasil.
function clearPreview() {
  stopCamera({ keepPreview: true });
  state.lastImage = null;
  if (state.imageUrl) {
    URL.revokeObjectURL(state.imageUrl);
    state.imageUrl = null;
  }
  el.image.removeAttribute("src");
  showSource(null);
  setPreviewMode("STANDBY");
  el.previewHint.textContent = state.model
    ? "Model termuat. Pilih kamera atau gambar untuk memulai."
    : "Media Anda hanya diproses di sesi browser ini.";
  clearDetections();
  setStatus(state.model ? "Model siap. Menunggu input." : "Menunggu inisialisasi model", state.model ? "ready" : "idle");
}

/* =====================================================================
   9. SLIDER & TEMA
   ===================================================================== */
function syncConfidence() {
  const min = Number(el.confidence.min);
  const max = Number(el.confidence.max);
  const value = Math.min(max, Math.max(min, Number(el.confidence.value)));
  const pct = (value - min) / (max - min);
  const thumb = 20;
  el.confidence.style.setProperty("--fill", `calc(${thumb / 2}px + ${pct} * (100% - ${thumb}px))`);
  const text = value.toFixed(2);
  el.chipConfidence.textContent = text;
  el.confidenceValue.value = text;
  el.confidenceValue.textContent = text;
}

const metaThemeColor = document.querySelector('meta[name="theme-color"]');

function applyTheme(theme, save) {
  document.documentElement.setAttribute("data-theme", theme);
  metaThemeColor?.setAttribute("content", theme === "dark" ? "#172554" : "#2563eb");
  el.themeToggle.setAttribute("aria-pressed", String(theme === "dark"));
  el.themeToggle.title = theme === "dark" ? "Ganti ke tema terang" : "Ganti ke tema gelap";
  if (save) {
    try { localStorage.setItem("theme", theme); } catch { /* abaikan */ }
  }
}

/* =====================================================================
   10. EVENT & INISIALISASI
   ===================================================================== */
el.startCamera.addEventListener("click", startCamera);
el.pauseBtn.addEventListener("click", togglePause);
el.stopCamera.addEventListener("click", () => {
  stopCamera();
  setStatus("Kamera dihentikan. Model tetap termuat.", state.model ? "ready" : "idle");
  el.previewHint.textContent = "Kamera mati. Model siap untuk input berikutnya.";
});
el.clearPreview.addEventListener("click", clearPreview);
el.plantRefresh.addEventListener("click", () => {
  el.plantRefresh.classList.remove("is-spinning");
  void el.plantRefresh.offsetWidth; // restart animasi
  el.plantRefresh.classList.add("is-spinning");
  clearPreview();
  setTimeout(() => el.plantRefresh.classList.remove("is-spinning"), 650);
});
el.chooseImage.addEventListener("click", () => el.imageFile.click());
el.imageFile.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  if (file) analyzeImage(file);
  event.target.value = "";
});
el.confidence.addEventListener("input", syncConfidence);
// Saat slider dilepas: analisis ulang gambar yang sedang ditampilkan.
el.confidence.addEventListener("change", () => {
  if (state.activeSource === "image") runImageInference();
});
el.themeToggle.addEventListener("click", () => {
  applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark", true);
});
// Ikuti pengaturan sistem selama pengguna belum memilih tema sendiri.
try {
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (event) => {
    if (!localStorage.getItem("theme")) applyTheme(event.matches ? "dark" : "light", false);
  });
} catch { /* abaikan */ }

// Inisialisasi tampilan
el.confidence.value = String(CONFIG.defaultConfidence);
syncConfidence();
applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light", false);
setPreviewMode("STANDBY");
clearDetections();
renderTiles();

window.__appReady = true; // dibaca skrip peringatan di index.html
loadModel();
