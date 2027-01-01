# Tài Liệu Kỹ Thuật — Tool Đồng Kiểm BBNT Đợt 2 (`bbnt-dot2-cloud.html`)

> File ghi chú kiến trúc, dữ liệu và tính năng của **Đợt 2** để bảo trì/mở rộng về sau (tương đương `dot3/DEV_NOTES.md` của Đợt 3).

## 1. Tổng quan & Entry Points
- **Live URL:** https://phamtung93.github.io/kiem-kho-hw/bbnt-dot2-cloud.html
- **Version manifest:** `version.json` (hiện tại: **`v2026.12.24-03`**)
- **Script tăng version:** `bump-version.ps1`

## 2. Cấu trúc module
| File | Vai trò chính |
|---|---|
| `bbnt-dot2-cloud.html` | Giao diện chính: Auth Gate, Header 1 hàng (z-40), thanh tìm kiếm/lọc dính (z-20), KPI, card danh sách box, modal kiểm kê, modal scanner, modal export/reset/quản lý user |
| `data/dot2-data.js` | Dữ liệu nhúng đã mã hóa (`ENC_XLS_ACTUALS`, `RAW_CASES` giải mã sau khi đăng nhập & được duyệt) |
| `js/app.js` | Quản lý state (`localStorage`/`sessionStorage`/backup), Undo/Redo, lọc theo Lô/Site/Trạng thái/Admin quick filter, render card Box-first, modal chi tiết kiểm đếm từng món con |
| `js/firebase-service.js` | Firebase v10 Compat (Auth Email + Google Sign-In, Firestore collection `dot2_checks`, khóa Mutex real-time chống ghi đè, phân quyền `admin` / `checker` / `viewer`, banner duyệt user mới) |
| `js/media-scanner.js` | Quét Barcode/QR (Native `BarcodeDetector` + `html5-qrcode`, chọn camera sau chính, Torch/Flash, Zoom `1x/1.8x/2.5x`, nhận súng quét USB/Bluetooth), chụp ảnh & watermark |
| `js/excel-export.js` | Xuất Excel bằng ExcelJS (gồm mẫu Form PL Gốc chỉ Power kèm ảnh và các báo cáo đồng kiểm) |

## 3. Nguồn dữ liệu chuẩn (Nguồn HCM)
*(Ghi theo thông tin nhúng trong `bbnt-dot2-cloud.html`)*
- **SL, Part, Box, SN (chính):** Packing List `SDPA0013H` (482 thùng) + `SDPA2353H` (5 thùng) — chỉ đếm dòng cha (**487 thùng · 1,203 SN**).
- **Trong / Ngoài Annex (chính):** `ANNEX_2DEC_POWER_H04_FINAL_CAP_NHAT_LL.xlsx` (sheet `HỒ CHÍ MINH`).
- **Tên Site:** ưu tiên `TRA CUU KIEN` (347) → `PL NOTE` (70) → `Map R5_xxx` (3).
- **PL BBNT (`PL BBNT_POWER_FTEL_SN 02DEC.xlsx`):** chỉ làm tham khảo (thiếu 128 thùng & cắt 50% SL).

## 4. Tính năng chính đã hoàn thiện
- **Xác thực & Phân quyền:** Email/Password + Google Login; Admin duyệt & cấp quyền trực tiếp trên tool; hỗ trợ khóa Mutex theo box khi có người đang chỉnh sửa.
- **Lọc & Tìm kiếm:** Tìm theo Box Name, Case #, SN, Model, Part No, Station, nhãn dán, ghi chú; lọc theo Lô (`IP` / `Power` / `WDM`), Trạng thái (`Chưa check` / `Đã check đủ` / `Có sai khác`), Site (dropdown có ô gõ nhanh + chuẩn hóa tên site), và lọc nhanh Admin (`Có ảnh`, `Không có ảnh`, `Ngoài Annex`, `Sót check món con`).
- **Kiểm đếm chi tiết:** 3 trạng thái mỗi box, kiểm đếm từng món con, Undo/Redo, lưu tạm 3 lớp trên trình duyệt, đồng bộ Firestore real-time và gửi webhook Google Sheet khi reset (Admin).
- **Tự kiểm tra phiên bản mới:** đọc `version.json`, hiển thị banner vàng yêu cầu tải lại trang.

## 5. Lịch sử bản vá gần nhất (`gh-pages`)
- `v2026.12.16-03`: Fix đè badge header & sticky bar trên iOS 14 Pro Max.
- `v2026.12.17-01`: Header 1 hàng gọn với menu sổ xuống trên mobile.
- `v2026.12.24-01`: Chuẩn hóa tên Site và thêm ô tìm nhanh trong dropdown lọc Site.
- `v2026.12.24-02`: Sửa lỗi dropdown `siteFilterMenu` không xổ khi tải/mở.
- `v2026.12.24-03`: Nâng `z-index` header (`z-40`) cao hơn thanh tìm kiếm/lọc (`z-20`) để menu phân quyền không bị che.
