# Dot 3 Lookup Tool — Dev Notes (`dot3/`)

> File ghi chú kỹ thuật để các lần sửa sau chỉ cần đọc file này là làm tiếp được ngay, không phải dò lại từ đầu.

## 1. Vị trí & Deploy
- **Repo:** `https://github.com/phamtung93/kiem-kho-hw` (branch **`gh-pages`**)
- **Live URL:** `https://phamtung93.github.io/kiem-kho-hw/dot3/`
- **Cấu trúc thư mục `dot3/`:**
  - `dot3/index.html` — Toàn bộ UI + JS (không cần build step, không đăng nhập/Firebase).
  - `dot3/data/dot3-data.js` — Dữ liệu gốc đã đối soát (`window.DOT3_DATA`, `~4.77 MB` raw).
  - `dot3/version.json` — Version manifest để trình duyệt tự kiểm tra bản mới.
  - `dot3/DEV_NOTES.md` — File mô tả này.
- **Thư viện dùng chung từ root repo:** `../html5-qrcode.min.js` (kèm CDN fallback).

## 2. Nguồn dữ liệu & Đối soát
Chỉ chứa dữ liệu **Đợt 3 · LOT 5 (15DEC) · Hồ Chí Minh** (tách biệt hoàn toàn với Đợt 2):
1. `DS_NGUON_THEO_DIEM_HO_CHI_MINH_LOT_5_15DEC.xlsx`
   - 223 điểm (`213 L4/R7` + `10 R6`: `HCM-R6-01..10`)
   - `2,007 SN` phân bổ (`MUC LUC` = `TRA CUU SN` = từng sheet điểm, **0 sai lệch**)
   - `1,115 SN` tồn kho ngoài BoQ (sheet `TON KHO - NGOAI BOQ`, không hiển thị trên danh sách box mặc định)
2. `DS_THIET_BI_IP_THEO_DIEM_HO_CHI_MINH_LOT_5_15DEC.xlsx`
   - 223 điểm (`213 L4/R7` + `10 R6`: `R6_234..243`)
   - `6,467 SN` phân bổ (`MUC LUC` = `TRA CUU SN` = từng sheet điểm, **0 sai lệch**)
   - `62 dòng` vật tư chung (sheet `VAT TU CHUNG`, không hiển thị trên danh sách box mặc định)

### Lưu ý đặt tên R6
- `213` điểm `L4` dùng chung mã `HCM-L4-001` → `HCM-L4-213`.
- `10` điểm `R6` trong 2 file gốc đặt tên khác nhau và không có bảng ánh xạ, nên giữ nguyên mã gốc từng file:
  - Nguồn (`POWER`): `HCM-R6-01` → `HCM-R6-10`
  - IP (`IP`): `R6_234` → `R6_243`

### Thống kê Box
- Tổng **641 Box** (`517` Power + `124` IP = `63` theo site + `61` từ sheet `VAT TU CHUNG`).
- Trong đó: `460` box riêng 1 site, `120` box gộp nhiều site, `61` box vật tư chung (file IP, nhãn `VT CHUNG-DOT3`).
- `1,115 SN` tồn kho ngoài BoQ (file Power) nằm trong 482 box sẵn có (0 box mới) và cũng đã được nạp vào đúng box tương ứng để tra cứu SN không sót.
- Không có box nào trộn chung cả `POWER` và `IP`.

## 3. Quy tắc giao diện & tính năng (bám theo `bbnt-dot2-cloud.html`)
- **KHÔNG có xác thực người dùng** (không Login / Firebase / Firestore / Mutex / Ảnh / Undo-Redo / Reset).
- **Hiển thị Box-first:** mỗi card ngoài danh sách là 1 `Box Name`, có:
  - Badge `Box Name` (nền tối `slate-800`)
  - Badge lô (`POWER` màu vàng cam / `IP` màu xanh)
  - **Nhãn dán:** `<SITE>-DOT3` (vd `HCM-L4-001-DOT3`). Nếu box 2 site → `SITE1, SITE2-DOT3`; >2 site → `CHUNG (N SITE)-DOT3`.
  - Tóm tắt ngắn: số vật tư, số S/N, Container.
- **Chi tiết vật tư (Modal) — chỉ giữ đúng 5 cột, KHÔNG kéo ngang:**
  - `Tên` · `Model` · `Số lượng` · `S/N` (chip bấm copy 1 chạm) · `Container No`
  - Mobile (`< 640px`): tự chuyển sang dạng **card dọc** để đối soát gọn trên 1 màn hình.
  - Desktop (`>= 640px`): bảng `table-fixed` vừa khung, tự xuống dòng.
  - Box gộp nhiều site: có dropdown lọc theo Site bên trong modal + nhãn `<SITE>-DOT3` từng dòng.
  - Khi mở từ ô tìm kiếm: tự highlight & ưu tiên dòng khớp, kèm nút bật/tắt `Chỉ dòng khớp` / `Tất cả`.
- **Lược bỏ** toàn bộ thông tin thừa: Contract No, P/L No, Vận đơn, Hộp con/CTN, Case #, Xuất xứ, Annex.
- **Tìm kiếm linh động:** đa từ khóa (AND), không phân biệt hoa/thường & dấu tiếng Việt, tìm trên: `Box Name`, `Site`, `Nhãn dán`, `Model`, `Tên/Mô tả (desc)`, `S/N`, `Container No`. Có xếp hạng ưu tiên (exact Box > prefix Box > exact S/N > exact Site).
- **Quét Barcode/QR:**
  - Hỗ trợ `CODE_128`, `CODE_39`, `QR_CODE`, `DATA_MATRIX`, `EAN_13`, `ITF`.
  - `qrbox(w, h)` động khớp **100%** với khung ngắm `#scanReticle`, ẩn `#reader__shaded_region` để tránh chồng 2 khung.
  - Ưu tiên `Native BarcodeDetector` (vòng lặp 50ms) + fallback `html5-qrcode`.
  - Tự chọn camera sau chính (`pickBestRearCameraId`), hỗ trợ `playsinline` trên iOS, nút **Flash/Torch**, nút **Zoom 1x/1.8x/2.5x**, âm báo **beep**, và nhận **máy quét USB/Bluetooth** (`keydown`).
- **Tự kiểm tra version mới:**
  - Hằng số `APP_VERSION` trong `dot3/index.html` PHẢI khớp với `version` trong `dot3/version.json`.
  - Tự gọi `version.json?t=<ms>` khi mở trang, mỗi 60s, và khi quay lại tab (`visibilitychange`). Có bản mới → hiện banner vàng mảnh `"Đã có bản mới (vX) — Tải lại"`.
- **Xuất Excel (`.xlsx`):** xuất đúng bộ cột `Box Name`, `Nhãn dán`, `Site`, `Tên`, `Model`, `Số lượng`, `S/N`, `Container No` theo bộ lọc hiện tại.

## 4. Quy trình cập nhật & Deploy nhanh
1. Sửa `dot3/index.html` (nếu đổi code) hoặc sinh lại `dot3/data/dot3-data.js` (nếu có Excel mới).
2. **Tăng đồng bộ version** ở cả 2 chỗ:
   - `APP_VERSION` & query `?v=...` trong `dot3/index.html`
   - `"version"` trong `dot3/version.json`
3. Kiểm tra cú pháp JS trước khi push:
   ```powershell
   node verify_dot3.js
   ```
4. Commit & push nhánh `gh-pages`:
   ```powershell
   git add dot3
   git commit -m "chore(dot3): ..."
   git push origin gh-pages
   ```

## 5. Lịch sử phiên bản
- `v2026.12.29-01`: Bản đầu tiên 4 tab + đối soát 452 sheet (0 sai lệch).
- `v2026.12.29-02`: Thiết kế lại Box-first bám `bbnt-dot2-cloud.html`, bỏ auth, nhãn `SITE-DOT3`, bảng 5 cột.
- `v2026.12.29-03`: Chuẩn hóa khung quét barcode + Torch/Zoom + Native BarcodeDetector; tìm kiếm đa từ khóa không dấu; modal responsive không kéo ngang (card mobile / table-fixed desktop); auto-check version mới; thêm `DEV_NOTES.md`.
- `v2026.12.29-04`: Box có nhiều site chung hiện nhãn phụ danh sách site chung ngay ngoài card chính (tự gộp dải liên tiếp như `HCM-L4-001 → HCM-L4-134`, có nút Xem hết nếu > 6 nhóm/site).
- `v2026.12.29-05`: Quét barcode toàn khung (bỏ crop `qrbox` cứng) + camera ưu tiên HD 1280×720 để nhận mã nghiêng/xéo/nhỏ nhanh & chính xác hơn; tối ưu check version mới (kiểm tra mỗi 30s, `focus`/`pageshow`/`visibilitychange`, no-cache header, bấm trực tiếp vào badge version để kiểm tra tay).
- `v2026.12.29-06`: Nạp bổ sung đủ **61 box** còn thiếu từ sheet `VAT TU CHUNG` (file IP, nhãn `VT CHUNG-DOT3`) và **1,115 SN** từ `TON KHO - NGOAI BOQ` (file Power) vào đúng box → tổng **641 Box** không sót dữ liệu từ cả 2 file.
