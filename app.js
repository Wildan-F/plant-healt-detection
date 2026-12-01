import { YOLO, annotate } from "@ultralytics/yolo";

/**
 * Objek Detection — YOLO26 browser inference
 * ------------------------------------------
 * Taruh model default di ./models/ agar aplikasi tetap jalan di GitHub Pages
 * maupun server lokal (python -m http.server).
 */
const CONFIG = Object.freeze({
  defaultModelPath: "models/yolo26n.onnx", // contoh model sendiri: "models/best.onnx"
  defaultConfidence: 0.25,                 // contoh: 0.5
  autoLoadModel: true,                     // muat model otomatis saat halaman dibuka
  annotation: {
    lineWidth: 3,
    font: "600 14px Manrope, sans-serif",
    labels: true,
    keypoints: true,
  },
});

const ICON_PLUS = '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 3v14M3 10h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m4 10 4 4 8-8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const $ = (selector) => document.querySelector(selector);
const elements = {
  video: $("#webcam"),
  image: $("#image-preview"),
  canvas: $("#overlay"),
  stage: $("#preview-stage"),
  emptyState: $("#empty-state"),
  statusIndicator: $("#status-indicator"),
  statusText: $("#status-text"),
  modelState: $("#model-state"),
  deviceState: $("#device-state"),
  previewMode: $("#preview-mode"),
  previewHint: $("#preview-hint-text"),
  modelPath: $("#model-path"),
  modelFile: $("#model-file"),
  modelFileLabel: $("#model-file-label"),
  loadModel: $("#load-model"),
  startCamera: $("#start-camera"),
  stopCamera: $("#stop-camera"),
  pauseBtn: $("#pause-btn"),
  cameraFacing: $("#camera-facing"),
  chooseImage: $("#choose-image"),
  imageFile: $("#image-file"),
  clearPreview: $("#clear-preview"),
  confidence: $("#confidence"),
  confidenceValue: $("#confidence-value"),
  detectionCount: $("#detection-count"),
  detectionBadge: $("#detection-badge"),
  inferenceTime: $("#inference-time"),
  fpsValue: $("#fps-value"),
  detectionList: $("#detection-list"),
};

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
};

/* ---------------- Helper UI ---------------- */

function setStatus(message, type = "idle") {
  elements.statusText.textContent = message;
  elements.statusIndicator.className = "status-indicator";
  if (type === "ready" || type === "running") elements.statusIndicator.classList.add("is-ready");
  if (type === "loading") elements.statusIndicator.classList.add("is-loading");
  if (type === "error") elements.statusIndicator.classList.add("is-error");
}

function setPreviewMode(label, live = false) {
  elements.previewMode.innerHTML = "";
  const dot = document.createElement("span");
  elements.previewMode.append(dot, document.createTextNode(` ${label}`));
  elements.previewMode.classList.toggle("is-live", live);
}

function setPauseUI(paused) {
  elements.pauseBtn.textContent = paused ? "Lanjut" : "Pause";
  elements.pauseBtn.classList.toggle("is-paused", paused);
}

function setStageAspect(width, height) {
  if (width > 0 && height > 0) elements.stage.style.aspectRatio = `${width} / ${height}`;
}

function showSource(sourceType) {
  state.activeSource = sourceType;
  elements.video.classList.toggle("is-visible", sourceType === "camera");
  elements.image.classList.toggle("is-visible", sourceType === "image");
  elements.canvas.classList.toggle("is-visible", sourceType !== null);
  elements.emptyState.hidden = sourceType !== null;
  if (sourceType === null) {
    elements.canvas.width = 0;
    elements.canvas.height = 0;
    elements.stage.style.aspectRatio = "";
  }
}

function listMessage(message, withIcon = true) {
  const empty = document.createElement("div");
  empty.className = "list-empty";
  if (withIcon) {
    const icon = document.createElement("span");
    icon.className = "list-empty-icon";
    icon.textContent = "⌁";
    empty.append(icon);
  }
  const text = document.createElement("span");
  text.textContent = message;
  empty.append(text);
  return empty;
}

function clearDetections(message = "Prediksi akan muncul di sini.") {
  elements.detectionCount.textContent = "—";
  elements.detectionBadge.textContent = "0";
  elements.inferenceTime.textContent = "—";
  elements.fpsValue.textContent = "—";
  elements.detectionList.replaceChildren(listMessage(message));
}

function buildRow({ name, meta, conf, color }) {
  const row = document.createElement("div");
  row.className = "detection-item";

  const swatch = document.createElement("span");
  swatch.className = "detection-swatch";
  if (typeof color === "string") swatch.style.setProperty("--swatch", color);

  const info = document.createElement("div");
  info.className = "detection-info";
  const nameEl = document.createElement("span");
  nameEl.className = "detection-name";
  nameEl.textContent = name;
  const metaEl = document.createElement("span");
  metaEl.className = "detection-meta";
  metaEl.textContent = meta;
  info.append(nameEl, metaEl);

  const score = document.createElement("span");
  score.className = "detection-score";
  score.textContent = Number.isFinite(conf) ? `${(conf * 100).toFixed(1)}%` : "—";

  row.append(swatch, info, score);
  return row;
}

function updateDetections(results, frameTime = null) {
  const boxes = Array.isArray(results?.boxes) ? results.boxes : [];
  const classification = results?.probs;
  const count = boxes.length || (classification?.name ? 1 : 0);

  elements.detectionCount.textContent = String(count);
  elements.detectionBadge.textContent = String(count);

  const inference = results?.speed?.inference;
  elements.inferenceTime.textContent = Number.isFinite(inference) ? inference.toFixed(1) : "—";

  if (frameTime !== null && state.lastFrameAt > 0) {
    const elapsed = frameTime - state.lastFrameAt;
    if (elapsed > 0) elements.fpsValue.textContent = (1000 / elapsed).toFixed(1);
  }
  if (frameTime !== null) state.lastFrameAt = frameTime;

  if (boxes.length) {
    const rows = [...boxes]
      .sort((a, b) => (b.conf ?? 0) - (a.conf ?? 0))
      .map((box) => buildRow({
        name: box.name || `Kelas ${box.cls ?? "?"}`,
        meta: `KELAS ${box.cls ?? "—"}${box.id !== undefined ? ` · TRACK ${box.id}` : ""}`,
        conf: box.conf,
        color: box.color,
      }));
    elements.detectionList.replaceChildren(...rows);
    return;
  }

  if (classification?.name) {
    elements.detectionList.replaceChildren(buildRow({
      name: classification.name,
      meta: `KELAS TERATAS ${classification.top1 ?? "—"}`,
      conf: classification.top1conf,
    }));
    return;
  }

  elements.detectionList.replaceChildren(
    listMessage("Tidak ada prediksi di atas ambang confidence saat ini.", false),
  );
}

function currentPredictionOptions() {
  return { conf: Number(elements.confidence.value) };
}

/* ---------------- Model ---------------- */

const DEVICE_ORDER = ["auto", "wasm", "cpu"];

async function fetchModelFile(url, onProgress) {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) {
    throw new Error(`file model tidak ditemukan (HTTP ${response.status}) di ${url}`);
  }
  const type = response.headers.get("content-type") || "";
  if (type.includes("text/html")) {
    throw new Error(`server mengembalikan halaman HTML, bukan file ONNX (${url})`);
  }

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
  elements.loadModel.disabled = true;
  elements.loadModel.textContent = "Memuat model…";
  setStatus("Memuat model dan menyiapkan runtime browser…", "loading");
  elements.modelState.textContent = "MEMUAT MODEL";

  const typedPath = elements.modelPath.value.trim() || CONFIG.defaultModelPath;
  try {
    const selectedFile = elements.modelFile.files?.[0];
    let source = selectedFile;
    if (!source) {
      const url = new URL(typedPath.replace(/^\.\//, ""), document.baseURI).href;
      source = await fetchModelFile(url, (p) =>
        setStatus(`Mengunduh model… ${Math.round(p * 100)}%`, "loading"));
    }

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

    elements.modelState.textContent = "MODEL SIAP";
    elements.deviceState.textContent = `DEVICE ${String(loaded.device || "auto").toUpperCase()}`;
    elements.chooseImage.disabled = false;
    elements.loadModel.innerHTML = `${ICON_CHECK} Muat Ulang Model`;
    setStatus(
      state.running ? "Model siap. Deteksi dimulai pada kamera." : "Model siap. Mulai kamera atau uji sebuah gambar.",
      state.running ? "running" : "ready",
    );
    elements.previewHint.textContent = "Model termuat. Pilih kamera atau gambar untuk memulai.";
    if (state.activeSource === "image" && state.lastImage) runImageInference();
  } catch (error) {
    console.error("Gagal memuat model YOLO26:", error);
    state.model = null;
    elements.modelState.textContent = "MODEL ERROR";
    elements.loadModel.innerHTML = `${ICON_PLUS} Muat Model`;
    setStatus(
      `Gagal memuat model: ${error?.message || "kesalahan tidak diketahui"}. ` +
      "Solusi: taruh file .onnx di folder models/ lalu isi path-nya, atau klik “Pilih file ONNX”.",
      "error",
    );
  } finally {
    state.isLoading = false;
    elements.loadModel.disabled = false;
  }
}

/* ---------------- Kamera ---------------- */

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
  elements.video.pause();
  elements.video.srcObject = null;
  elements.stopCamera.disabled = true;
  elements.pauseBtn.disabled = true;
  setPauseUI(false);
  elements.startCamera.disabled = false;

  if (!keepPreview && state.activeSource === "camera") {
    showSource(null);
    setPreviewMode("STANDBY");
  }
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
        facingMode: { ideal: elements.cameraFacing.value },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    });

    elements.video.srcObject = state.stream;
    await elements.video.play();
    setStageAspect(elements.video.videoWidth, elements.video.videoHeight);
    showSource("camera");
    state.running = true;
    state.paused = false;
    state.lastFrameAt = 0;
    elements.stopCamera.disabled = false;
    elements.pauseBtn.disabled = false;
    elements.startCamera.disabled = true;
    elements.previewHint.textContent = "Frame kamera diproses secara lokal di browser ini.";
    setPreviewMode("KAMERA LIVE", true);
    setStatus(
      state.model ? "Kamera aktif. Menjalankan inferensi…" : "Kamera aktif. Muat model untuk memulai deteksi.",
      "running",
    );
    clearDetections(state.model ? "Menunggu prediksi pertama…" : "Muat model untuk memulai deteksi.");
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
    const results = await state.model.predict(elements.video, currentPredictionOptions());
    if (state.running) {
      await annotate(elements.canvas, elements.video, results, CONFIG.annotation);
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
    elements.video.pause();
    setPauseUI(true);
    setPreviewMode("DIJEDA");
    setStatus("Deteksi dijeda. Tekan Lanjut untuk meneruskan.", "ready");
  } else {
    state.paused = false;
    state.lastFrameAt = 0;
    setPauseUI(false);
    try { await elements.video.play(); } catch { /* abaikan */ }
    setPreviewMode("KAMERA LIVE", true);
    setStatus("Kamera aktif. Menjalankan inferensi…", "running");
    runCameraLoop();
  }
}

/* ---------------- Gambar ---------------- */

async function runImageInference() {
  const image = state.lastImage;
  if (!image || state.imageBusy) return;
  if (!state.model) {
    setStatus("Gambar ditampilkan. Muat model untuk mendeteksi objek.", "ready");
    clearDetections("Muat model untuk menganalisis gambar.");
    return;
  }
  state.imageBusy = true;
  try {
    setStatus("Menganalisis gambar…", "loading");
    const results = await state.model.predict(image, currentPredictionOptions());
    await annotate(elements.canvas, image, results, CONFIG.annotation);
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
  clearDetections(state.model ? "Menganalisis gambar…" : "Muat model untuk menganalisis gambar.");
  setStatus("Memuat gambar…", "loading");
  setPreviewMode("UJI GAMBAR");
  elements.previewHint.textContent = `Gambar lokal: ${file.name}`;

  const image = new Image();
  image.decoding = "async";
  image.onload = async () => {
    elements.image.src = state.imageUrl;
    setStageAspect(image.naturalWidth, image.naturalHeight);
    showSource("image");
    state.lastImage = image;
    await runImageInference();
  };
  image.onerror = () => setStatus("Gambar tidak dapat dibaca oleh browser ini.", "error");
  image.src = state.imageUrl;
}

function clearPreview() {
  stopCamera({ keepPreview: true });
  state.lastImage = null;
  if (state.imageUrl) {
    URL.revokeObjectURL(state.imageUrl);
    state.imageUrl = null;
  }
  elements.image.removeAttribute("src");
  showSource(null);
  setPreviewMode("STANDBY");
  elements.previewHint.textContent = state.model
    ? "Model termuat. Pilih kamera atau gambar untuk memulai."
    : "Media Anda hanya diproses di sesi browser ini.";
  clearDetections();
  setStatus(
    state.model ? "Model siap. Menunggu input." : "Menunggu inisialisasi model",
    state.model ? "ready" : "idle",
  );
}

/* ---------------- Event ---------------- */

elements.loadModel.addEventListener("click", loadModel);
elements.startCamera.addEventListener("click", startCamera);
elements.pauseBtn.addEventListener("click", togglePause);
elements.stopCamera.addEventListener("click", () => {
  stopCamera();
  setStatus("Kamera dihentikan. Model tetap termuat.", "ready");
  elements.previewHint.textContent = "Kamera mati. Model siap untuk input berikutnya.";
});
elements.clearPreview.addEventListener("click", clearPreview);
elements.chooseImage.addEventListener("click", () => elements.imageFile.click());
elements.imageFile.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  if (file) analyzeImage(file);
  event.target.value = "";
});
elements.modelFile.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  elements.modelFileLabel.textContent = file ? file.name : "Pilih file ONNX";
  if (file) loadModel(); // langsung muat model yang dipilih
});
elements.modelPath.addEventListener("keydown", (event) => {
  if (event.key === "Enter") loadModel();
});
elements.confidence.addEventListener("input", () => {
  const value = Number(elements.confidence.value).toFixed(2);
  elements.confidenceValue.value = value;
  elements.confidenceValue.textContent = value;
});
// Saat slider dilepas: analisis ulang gambar yang sedang ditampilkan.
elements.confidence.addEventListener("change", () => {
  if (state.activeSource === "image") runImageInference();
});
elements.cameraFacing.addEventListener("change", () => {
  if (state.running) startCamera();
});

/* ---------------- Inisialisasi ---------------- */

elements.confidence.value = String(CONFIG.defaultConfidence);
elements.confidenceValue.value = CONFIG.defaultConfidence.toFixed(2);
elements.confidenceValue.textContent = CONFIG.defaultConfidence.toFixed(2);
elements.modelPath.value = CONFIG.defaultModelPath;
clearDetections();

window.__appReady = true; // dibaca ui-extras.js untuk mendeteksi modul gagal dimuat
if (CONFIG.autoLoadModel) loadModel();
