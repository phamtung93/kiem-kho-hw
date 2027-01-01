# Kiểm Kho Hardware — FTEL HCM (Đợt 2 & Đợt 3)

Repository quản lý mã nguồn và phiên bản cho bộ web tool kiểm kê / tra cứu hàng hóa thiết bị Nguồn (Power), IP và DWDM khu vực Hồ Chí Minh.

## 1. Live URLs (GitHub Pages — branch `gh-pages`)
| Tool | URL | Phiên bản hiện tại | Tài liệu chi tiết |
|---|---|---|---|
| **Đợt 2 (Cloud Sync)** | https://phamtung93.github.io/kiem-kho-hw/bbnt-dot2-cloud.html | `v2026.12.24-03` | [`DOCS_DOT2.md`](DOCS_DOT2.md) |
| **Đợt 2 (Offline cũ)** | https://phamtung93.github.io/kiem-kho-hw/bbnt-dot2.html | — | *(bản tĩnh cũ)* |
| **Đợt 3 (LOT 5 - 15DEC)** | https://phamtung93.github.io/kiem-kho-hw/dot3/ | `v2026.12.29-06` | [`dot3/DEV_NOTES.md`](dot3/DEV_NOTES.md) |

> **Lưu ý về quyền riêng tư (Private/Public):** Repo `phamtung93/kiem-kho-hw` hiện đang **Public** vì GitHub Pages miễn phí yêu cầu repo Public để publish 2 link trên. Nếu chuyển sang **Private**, 2 link GitHub Pages sẽ ngừng truy cập ngay. Khuyến nghị: khi muốn giấu source thì tạo repo Private riêng để dev/quản lý version, chỉ đẩy bản build ra repo Public khi cần phát hành cho người dùng.

## 2. Cấu trúc thư mục (`gh-pages`)
```text
kiem-kho-hw/
├── README.md                  # Tài liệu tổng quan (file này)
├── DOCS_DOT2.md               # Mô tả chi tiết kiến trúc & tính năng Đợt 2
├── bbnt-dot2-cloud.html       # Giao diện chính Đợt 2 (Firebase Auth + Firestore)
├── bbnt-dot2.html             # Bản Đợt 2 offline cũ (1 file)
├── index.html                 # Trang gốc Đợt 2
├── html5-qrcode.min.js        # Thư viện quét Barcode/QR dùng chung
├── version.json               # Manifest version cho Đợt 2
├── bump-version.ps1           # Script tăng version Đợt 2
├── data/
│   └── dot2-data.js           # Dữ liệu mã hóa Đợt 2 (~1.69 MB)
├── js/
│   ├── app.js                 # State, lock, filter, danh sách box & modal kiểm kê Đợt 2
│   ├── firebase-service.js    # Firebase Auth, phân quyền, đồng bộ & khóa Mutex real-time
│   ├── media-scanner.js       # Camera scanner, Native BarcodeDetector, chụp ảnh watermark
│   └── excel-export.js        # Xuất báo cáo Excel (ExcelJS)
└── dot3/
    ├── DEV_NOTES.md           # Mô tả chi tiết dữ liệu, đối soát & tính năng Đợt 3
    ├── index.html             # Tool tra cứu Box-first Đợt 3 (không đăng nhập)
    ├── version.json           # Manifest version cho Đợt 3
    └── data/
        └── dot3-data.js       # Dữ liệu đối soát Đợt 3 LOT 5 (~4.77 MB, 641 Box)
```

## 3. So sánh nhanh Đợt 2 vs Đợt 3
| Tiêu chí | Đợt 2 (`bbnt-dot2-cloud.html`) | Đợt 3 (`dot3/`) |
|---|---|---|
| Mục đích | Đồng kiểm thực địa nhiều người, lưu kết quả & ảnh | Tra cứu nhanh Box → Site & vật tư (chỉ đọc) |
| Xác thực / Cloud | Firebase Auth (Email/Google) + Firestore + Mutex lock | **Không cần đăng nhập** (mở link dùng ngay) |
| Dữ liệu | Nguồn HCM (`487` thùng, `1,203` SN) + IP/DWDM | `641` Box (`517` Power + `124` IP; `8,474` SN + `1,115` tồn kho) |
| Nhãn dán | Theo lô/trạm/Annex | `<SITE>-DOT3` (gộp dải cho box chung) |
| Quét Barcode/QR | Camera + Torch + Zoom + Native `BarcodeDetector` + súng USB | Toàn khung HD (`1280×720`) + Torch + Zoom + Native `BarcodeDetector` + súng USB |
| Xuất Excel | Có (nhiều mẫu báo cáo kèm ảnh) | Có (5 cột gọn: Tên, Model, SL, S/N, Container No) |
| Auto-check bản mới | Có (`version.json`) | Có (`dot3/version.json`, 30s + no-cache + bấm badge) |

## 4. Lưu ý nhánh Git
- **`gh-pages`:** đang chứa bản mới nhất của **cả Đợt 2 và Đợt 3** (được GitHub Pages deploy trực tiếp).
- **`main`:** nhánh cũ hơn (chưa có `dot3/`, `js/`, `data/`, và các bản vá `v2026.12.24-01..03`).

## 5. Quy trình tăng version & deploy
- **Đợt 2:** chạy `bump-version.ps1` hoặc cập nhật đồng bộ `version.json` + badge version trong `bbnt-dot2-cloud.html`.
- **Đợt 3:** xem chi tiết mục 4 trong [`dot3/DEV_NOTES.md`](dot3/DEV_NOTES.md) (cập nhật đồng bộ `APP_VERSION`, `?v=...` trong `dot3/index.html` và `dot3/version.json`).
- Commit & push lên nhánh `gh-pages` → GitHub Pages tự build sau ~30–60 giây.
