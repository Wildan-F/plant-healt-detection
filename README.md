<div align="center">

# 🍅 Deteksi Kesehatan Daun Tomat

**Aplikasi web untuk mendeteksi kondisi kesehatan tanaman tomat melalui foto daunnya, langsung dari browser.**

<p>
  <img alt="YOLO26n" src="https://img.shields.io/badge/YOLO26n-Computer%20Vision-111827?style=flat-square">
  <img alt="ONNX" src="https://img.shields.io/badge/Model-ONNX-00599C?style=flat-square">
  <img alt="JavaScript" src="https://img.shields.io/badge/JavaScript-ES%20Modules-F7DF1E?style=flat-square&logo=javascript&logoColor=111827">
  <img alt="WebGPU" src="https://img.shields.io/badge/Akselerasi-WebGPU-7C3AED?style=flat-square">
  <img alt="WebAssembly" src="https://img.shields.io/badge/Fallback-WebAssembly-654FF0?style=flat-square&logo=webassembly&logoColor=white">
  <img alt="License AGPL-3.0" src="https://img.shields.io/badge/Lisensi-AGPL--3.0-blue?style=flat-square">
</p>

<p><em>Situs statis · Inferensi di sisi klien (browser) · Tanpa server backend</em></p>

<p>
  <a href="https://wildan-f.github.io/plant-healt-detection/">
    <img alt="Demo" src="https://img.shields.io/badge/DEMO-Buka%20Aplikasi-16A34A?style=for-the-badge&logo=googlechrome&logoColor=white">
  </a>
</p>

</div>

---

## Tentang proyek ini

Aplikasi ini membantu mendeteksi kondisi daun tanaman tomat **Sehat** atau **Sakit** menggunakan model deteksi objek YOLO26n yang berjalan langsung di browser pengguna. Pengguna dapat mengambil foto melalui kamera perangkat atau mengunggah gambar daun untuk dianalisis.

Karena seluruh proses inferensi berjalan di browser (bukan di server), gambar yang diunggah atau diambil dari kamera **tidak dikirim ke server aplikasi mana pun**. Browser hanya perlu mengunduh model dan aset runtime saat pertama kali membuka halaman.

## Kelas yang dideteksi

| Kelas | Keterangan |
|---|---|
| `Healthy` (Sehat) | Daun tomat hijau dan tidak menunjukkan tanda-tanda penyakit |
| `Diseased` (Sakit) | Daun tomat menunjukkan tanda-tanda penyakit/kerusakan |

## Teknologi yang digunakan

| Teknologi | Peran dalam proyek |
|---|---|
| [Ultralytics YOLO26n](https://docs.ultralytics.com/models/yolo26/) | Model computer vision (varian *nano*, ringan) untuk deteksi objek |
| [`@ultralytics/yolo`](https://github.com/ultralytics/inference/tree/main/web) | Library browser untuk memuat model, menjalankan prediksi, dan menggambar anotasi |
| [ONNX](https://onnx.ai/) | Format model yang dimuat oleh runtime inferensi di browser |
| WebGPU | Akselerasi perangkat keras saat didukung oleh browser/perangkat |
| WebAssembly (WASM) / CPU | Jalur cadangan (*fallback*) saat WebGPU tidak tersedia |
| HTML, CSS, JavaScript | Struktur, tampilan, dan logika antarmuka aplikasi |
| GitHub Pages + GitHub Actions | Hosting statis dan deployment otomatis |

## Fitur

| Fitur | Deskripsi |
|---|---|
| Deteksi foto | Mengambil foto daun langsung dari kamera perangkat (belakang) |
| Deteksi Video | Mendeteksi tanaman secara langsung tanpa mengambil gambar |
| Deteksi via unggah gambar | Memilih gambar dari galeri/perangkat untuk dianalisis |
| Confidence threshold | Mengatur ambang batas minimum kepercayaan prediksi |
| Panel hasil deteksi | Menampilkan kelas terdeteksi (Sehat/Sakit) beserta nilai confidence |
| Antarmuka responsif | Menyesuaikan tampilan untuk desktop, tablet, dan ponsel |
| Deployment statis | Dapat dipublikasikan dengan GitHub Pages + workflow Actions yang sudah tersedia |

---

## Memulai proyek

### 1. Clone repository

```bash
git clone https://github.com/Wildan-F/plant-healt-detection.git
cd plant-healt-detection
```

### 2. Siapkan model ONNX

Aplikasi mendapat model dari path `models/` - anda dapat mengubah nya dengan file milik kamu sendiri Jika kamu melatih model sendiri dengan Ultralytics dan ingin mengekspornya ke ONNX:

```bash
python -m pip install --upgrade ultralytics

python - <<'PY'
from ultralytics import YOLO
model = YOLO("best.pt")
model.export(format="onnx")
PY
```

Pindahkan file `best.onnx` hasil ekspor ke folder `models/` pada repository.
```text
models/best.onnx
```

### 3. Jalankan secara lokal

Akses kamera memerlukan konteks aman (**HTTPS** atau **localhost**). Membuka `index.html` langsung lewat `file://` dapat membuat browser menolak akses kamera.

```bash
python -m http.server 8000
```

Lalu buka di browser:

```text
http://localhost:8000
```

Atau gunakan ekstensi live server pada editor kode (mis. Live Server di VS Code).

### 4. Deploy ke GitHub Pages

Repository ini sudah menyertakan workflow di `.github/workflows/pages.yml`. Langkah-langkahnya:

1. Pastikan model ONNX sudah ada di `models/` dan seluruh perubahan sudah di-commit.
2. Push ke branch `main`.
3. Buka **Settings → Pages**.
4. Pada **Build and deployment**, atur **Source** ke **GitHub Actions**.
5. Buka tab **Actions**, cek status workflow deployment.
6. Setelah selesai, buka URL yang ditampilkan — biasanya berbentuk:

```text
https://wildan-f.github.io/plant-healt-detection/
```

---

## Struktur proyek

```text
.
├── .github/
│   └── workflows/
│       └── pages.yml       # Workflow deployment GitHub Pages
├── models/
│   └── best.onnx           # Model deteksi (sesuaikan nama file)
├── main.js                  # Pemuatan model, inferensi, dan logika UI
├── index.html              # Markup aplikasi dan import map
├── style.css               # Layout dan gaya visual
├── LICENSE                 # GNU Affero General Public License v3.0
└── README.md               # Dokumentasi proyek
```

## Konfigurasi

Pengaturan utama berada di bagian atas `app.js`:

```js
const CONFIG = Object.freeze({
  defaultModelPath: "models/best.onnx", // Ganti dengan model kamu
  defaultConfidence: 0.5,
  annotation: {
    lineWidth: 2,
    font: "600 14px Manrope, sans-serif",
    labels: true,
    keypoints: true,
  },
});
```

| Ingin mengubah… | Lihat di sini |
|---|---|
| Nama/lokasi file model default | `CONFIG.defaultModelPath` di `app.js` |
| Ambang confidence awal | `CONFIG.defaultConfidence` di `app.js` |
| Tampilan kotak/label anotasi | `CONFIG.annotation` di `app.js` |
| Warna, jarak, dan layout | `style.css` |
| Judul halaman, teks antarmuka | `index.html` |
| Daftar hasil deteksi yang ditampilkan | fungsi `updateDetections()` di `app.js` |

## Catatan kompatibilitas, privasi, dan performa

- Gunakan browser modern yang mendukung JavaScript modules.
- Akses kamera memerlukan izin pengguna dan konteks aman (`https://` atau `http://localhost`).
- Ketersediaan WebGPU tergantung browser, perangkat keras, dan driver. Jika tidak tersedia, aplikasi otomatis beralih ke CPU/WASM (performa bisa lebih lambat).
- Gambar/kamera tidak dikirim ke backend aplikasi; seluruh inferensi berjalan di browser. Namun browser tetap mengunduh model dan aset runtime (termasuk dari CDN pihak ketiga) saat pertama kali digunakan, sehingga koneksi internet tetap diperlukan.
- Simpan path model secara relatif (mis. `models/best.onnx`) agar tetap berfungsi saat di-deploy ke GitHub Pages.

## Tips pemecahan masalah

| Masalah | Yang perlu diperiksa |
|---|---|
| Model gagal dimuat / `404` | Pastikan nama file pada `CONFIG.defaultModelPath` sama persis dengan nama file di folder `models/` (perhatikan huruf besar/kecil dan spasi). |
| Berhasil di lokal, gagal di GitHub Pages | Pastikan path model relatif dan file model ikut ter-commit/ter-deploy. |
| Kamera tidak bisa diakses | Buka lewat HTTPS/localhost, izinkan akses kamera di browser, pastikan tidak dipakai aplikasi lain. |
| WebGPU tidak tersedia | Normal di sebagian browser/perangkat; aplikasi akan memakai fallback CPU/WASM. |
| Prediksi lambat | Gunakan model ukuran *nano* (YOLO26n), tutup tab berat lainnya, atau uji di perangkat dengan dukungan WebGPU. |

## Lisensi

Proyek ini menggunakan lisensi **GNU Affero General Public License v3.0 (AGPL-3.0)**, mengikuti ketentuan lisensi default Ultralytics YOLO. Lihat [`LICENSE`](./LICENSE) untuk teks lengkap.

Komponen pihak ketiga mengikuti lisensinya masing-masing:

- [Lisensi Ultralytics](https://www.ultralytics.com/license)
- [Ultralytics browser inference](https://github.com/ultralytics/inference/tree/main/web)
- [ONNX](https://onnx.ai/)

---

<div align="center">

**Dibuat untuk membantu petani dan peneliti mengenali kesehatan tanaman tomat lebih cepat.**

</div>
