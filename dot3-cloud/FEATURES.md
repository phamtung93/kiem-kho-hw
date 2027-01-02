# Mô Tả Tính Năng — Tool Kiểm Kho Đợt 3 Cloud (`dot3-cloud/`)

> Tài liệu chuẩn hóa các tính năng & luồng thao tác của **Đợt 3 Cloud** để các lần bảo trì / nâng cấp sau chỉ cần đọc file này là nắm trọn ngay.

## 1. Thông tin triển khai & Dữ liệu
- **Live URL:** https://phamtung93.github.io/kiem-kho-hw/dot3-cloud/
- **Version hiện tại:** `v2027.01.03-01` (manifest: `dot3-cloud/version.json`)
- **Repo quản lý source (Private):** `https://github.com/phamtung93/kiem-kho-hw-private` (`main`)
- **Repo publish (Public):** `https://github.com/phamtung93/kiem-kho-hw` (`gh-pages`)
- **Dữ liệu nguồn (CHỈ lấy từ 2 file Excel gốc Đợt 3 LOT 5 - 15DEC HCM, không dùng PL/PKL khác):**
  1. `DS_NGUON_THEO_DIEM_HO_CHI_MINH_LOT_5_15DEC.xlsx` — **517 Box** Nguồn (`POWER`), gồm `2,007 S/N` phân bổ + `1,115 S/N` tồn kho ngoài BoQ.
  2. `DS_THIET_BI_IP_THEO_DIEM_HO_CHI_MINH_LOT_5_15DEC.xlsx` — **124 Box** Thiết bị IP (`IP`), gồm `63` box theo site (`6,467 S/N`) + `61` box vật tư chung (`VT CHUNG-DOT3`).
  - **Tổng:** **641 Box**, **9,589 S/N**.

## 2. Xác thực & Phân quyền (Cloud Sync)
- **Đăng nhập Google / Email** dùng chung Firebase project `kiem-kho-hw-ftel` và collection `users/{email}` (tài khoản đã duyệt ở Đợt 2 dùng ngay).
- **Cô lập dữ liệu hoàn toàn với Đợt 2:**
  - `STORAGE_KEY` riêng: `kiemkho_dot3_cloud_v1`.
  - Mọi document kiểm kê trên Firestore gắn prefix **`D3__`** (`D3__POWER__...`, `D3__IP__...`).
  - Nút Reset Cloud (Admin) chỉ xóa doc `D3__`, tuyệt đối không chạm Đợt 2.
- **Quyền Check / Edit / Reset:**
  - `viewer`: chỉ xem.
  - `checker` / `admin`: **được phép check, sửa lại box dù đã có người khác check trước đó**, và có thể **Reset về Chưa check (kèm hộp thoại xác nhận)**. Chỉ khóa khi có người khác đang mở chỉnh sửa *live* cùng lúc để chống ghi đè.

## 3. Luồng kiểm kê & Tính năng chính
### A. Màn hình chính (Card Box-first)
- **Tìm kiếm linh động đa từ khóa (không dấu, logic AND)** trên: `Box Name`, `Site`, `Nhãn dán`, `Site chung`, `Model`, `S/N`, `Container No`, `Tên/Mô tả (desc)`.
- **Quét Barcode / QR:** Camera live (Native `BarcodeDetector` + `html5-qrcode`, Flash, Zoom `1x/1.8x/2.5x`) + súng quét USB/Bluetooth.
- **Thông tin hiển thị gọn trên Card:** `Box Name`, lô (`POWER` / `IP`), nhãn dán chính **`<SITE>-DOT3`**, nhãn phụ **`Site chung (N): <dải site>`** (tự gộp dải liên tiếp), số vật tư, `Container No`.
- **Chỉ hiển thị trạng thái đã check hay chưa + ai check** (KHÔNG cho tick checkbox ngoài màn hình chính — phải vào xem chi tiết từng box mới đánh check).

### B. Bên trong Modal Xem chi tiết từng Box
1. **Nhãn dán chính & Trạng thái:** hiện rõ `<SITE>-DOT3`, nhãn phụ site chung (nếu có), người đã check + thời gian, và nút **`Reset`** *(có xác nhận)* khi box đã check.
2. **Danh sách vật tư + Check từng vật tư GỘP LÀM 1 (không kéo ngang):**
   - Mỗi vật tư hiển thị vừa đủ thông tin đối soát: **Tên · Model · Số lượng · S/N** *(chip bấm copy nhanh)* **· Container No**.
   - Nút check linh hoạt ngay trên từng món: **`Đủ`** / **`Thiếu - Sai`** (chỉ bung ô nhập SL thực tế, SN thực tế, ghi chú & chụp ảnh lỗi khi bấm `Thiếu - Sai`).
   - Hỗ trợ nút nhanh **`Check tất cả đủ`**, **`Bỏ check`**, và **`Thêm vật tư dư`**.
3. **Chỉ ghi nhận lên Cloud khi bấm nút `Xác nhận`:**
   - Mọi thao tác tick/sửa trong modal chỉ lưu **nháp cục bộ** (`_draftBoxState`).
   - Chỉ khi nhấn nút **`Xác nhận`** (`Hoàn tất`) ở chân modal mới ghi 1 lần duy nhất (`partChecks`, `extraItems`, `status`, `note`, `checkedBy`, `checkedAt`) lên Firestore.
4. **Chụp ảnh & Upload Cloud nhanh:**
   - Nhắc rõ: **1 ảnh gần** (tem/vật tư) + **1 ảnh bao trọn** (không gian vị trí thùng đang để).
   - Bảng xác nhận ảnh có đủ 3 nút: **`Hủy`** · **`Lưu & Chụp thêm`** *(upload nền song song & mở lại camera ngay)* · **`Lưu & Tải lên`**.
   - Nén ảnh JPEG tối ưu (`960px`, quality `0.72`) và upload song song (`Promise.all`) để đẩy lên Cloud nhanh hơn.
   - **Khung Placeholder cố định (`aspect-square` skeleton):** vẽ sẵn đúng số lượng ảnh dự kiến (`photoCount`) khi đang chờ tải, kết hợp `overscroll-contain` + `-webkit-overflow-scrolling: touch` để không giật layout và cuộn mượt trên mobile/iOS.

### C. Kiểm tra phiên bản mới (Auto-Update)
- Kiểm tra `./version.json` với header `no-cache, no-store` sau **0.5s**, mỗi **30s**, và khi **`focus` / `pageshow` / `visibilitychange`**.
- Có bản mới → hiện banner vàng nổi bật **`Tải lại trang`**. Có thể bấm trực tiếp badge version trên header để kiểm tra tay.

## 4. Lịch sử phiên bản (`dot3-cloud/`)
- `v2027.01.02-01`: Khởi tạo `dot3-cloud/` clone từ Đợt 2 (Google Auth + Firestore `D3__`, 641 Box).
- `v2027.01.02-02`: Rút gọn PL/Annex thừa, tìm kiếm đa từ khóa không dấu, bảng 5 cột, check version 30s.
- `v2027.01.03-01`: Đưa thao tác check vào trong modal (gộp bảng vật tư + check từng món làm 1), draft + chỉ lưu khi bấm `Xác nhận`, mở quyền edit/reset có xác nhận, nút `Lưu & Chụp thêm` upload nền nhanh, skeleton placeholder ảnh cố định chống giật/lỗi scroll, thêm `FEATURES.md`.
- `v2027.01.03-02`: Tích hợp **khung camera chụp thẳng ngay trên tool (`#quickCamModal`)** — bấm 1 chạm `Chụp & Lưu`, tự đóng dấu watermark & upload nền song song, chụp liên tiếp nhiều tấm không thoát ra app Camera (fallback tự động sang `input file` nếu máy chặn `getUserMedia`).
- `v2027.01.03-03`: Chuyển về luồng **2 nút bấm tối ưu cho iOS/Android**: bấm `Chụp ảnh` → mở thẳng app Camera gốc → bấm `Sử dụng ảnh` → **tự đóng dấu watermark góc dưới trái `0.5x` & đẩy thẳng lên Cloud** (bỏ qua bảng xem trước xác nhận; không ưng thì bấm nút `×` xóa trực tiếp trên ảnh).
- `v2027.01.03-04`: Tách khối **`Thao tác nhanh cả Box`** nổi bật thành 3 nút cân đều 1 hàng (`Tất cả đủ`, `Bỏ check`, `+ Hàng dư`) không rớt hàng trên mobile; thu gọn nhẹ modal chi tiết (`w-[94vw] max-h-[88dvh]`, bo tròn 4 góc + viền/bóng nổi) nhìn rõ là cửa sổ overlay.
- `v2027.01.03-05`: Tách hẳn Firestore sang collection riêng của Đợt 3 (**`dot3_checks`**, **`dot3_config`**) không đọc/ghi `dot2_checks`/`dot2_config`; đổi sang **thumbnail `240px` + lazy-load ảnh gốc `photo_full`** (không cache ảnh trong RAM); **lazy-load `ExcelJS`** chỉ khi bấm xuất Excel; giữ `dot3-cloud-data.js` load lại theo version mới; thêm `viewport-fit=cover` cho iPhone.
- `v2027.01.03-06`: Luôn hiển thị cả **`Nhãn chính`** và **`Nhãn phụ`** trên cả card ngoài lẫn modal chi tiết; box có site chung ghi rõ **`Nhãn phụ (N site): ...`**, box không có thông tin (đơn site & 61 box `VT CHUNG` không ghi site trong Excel gốc) ghi rõ **`Nhãn phụ: Không có`**.
