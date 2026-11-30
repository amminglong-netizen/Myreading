# Novel Reader

Ứng dụng đọc truyện chữ cho **iOS và Android** (React Native + Expo SDK 58, TypeScript).
Nhập ebook **PDF** (ưu tiên), **EPUB**, **TXT**, **DOCX** → tự trích xuất văn bản, dọn header/footer,
ghép đoạn bị ngắt, **tự nhận diện chương** → đọc như app truyện chữ, hoàn toàn offline.

- Hai chế độ đọc: **lật trang** (tự phân trang theo màn hình) và **cuộn dọc** (tự nối chương tiếp theo); chuyển qua lại giữ đúng vị trí.
- **Copy văn bản**: bôi đen bằng thao tác gốc của hệ điều hành (chọn một phần, Chọn tất cả, Sao chép), nút Sao chép chương, sao chép nhiều chương (giới hạn 500.000 ký tự).
- Tuỳ chỉnh: phông, cỡ chữ, độ đậm, giãn dòng, giãn chữ, cách đoạn, căn lề, thụt đầu dòng, lề, 4 giao diện (Sáng/Sepia/Tối/AMOLED), hướng lật trang.
- Thư viện: bìa (trang đầu PDF hoặc bìa tự tạo), tìm kiếm không dấu, sắp xếp, lọc, Đọc tiếp, Yêu thích, Mới thêm.
- Mục lục, đánh dấu đã đọc, chỉnh sửa chương (đổi tên, gộp, tách, thêm, xoá ranh giới sai — không mất chữ).
- Dấu trang, đánh dấu (highlight) đoạn văn, ghi chú; tiến độ lưu SQLite (WAL), khôi phục đúng vị trí sau khi tắt app.
- PDF scan: tự phát hiện, OCR tiếng Việt/Anh (Tesseract), **kiểm tra & sửa kết quả trước khi lưu**; trang nhận dạng kém bị loại thay vì tạo nội dung sai.

## Chạy thử nhanh

Yêu cầu: Node 20+ (khuyến nghị 22), máy có cùng mạng Wi-Fi với điện thoại.

```bash
npm install
npx expo start
```

Quét mã QR bằng **Expo Go** (iOS: app Camera; Android: app Expo Go). Mọi module native dùng trong app
(`expo-sqlite`, `react-native-webview`, `expo-file-system`, `expo-document-picker`, `expo-clipboard`, …)
đều có sẵn trong Expo Go SDK 58, nên không cần build riêng để thử.

Bản cài đặt thật (TestFlight / APK / Play Store): xem [docs/BUILD.md](docs/BUILD.md).

## Kiểm thử

```bash
npm run typecheck     # TypeScript
npx expo lint         # ESLint (expo config + react-hooks)
npm test              # Jest: 80 test (engine, PDF thật, SQLite, dịch vụ)
npm run test:browser  # 17 test runtime đọc truyện trong Chrome thật (cần Playwright + Chrome)
npm run fixtures      # tạo lại bộ PDF mẫu (Python + reportlab)
```

Kết quả chi tiết: [docs/TEST_REPORT.md](docs/TEST_REPORT.md).

## Tài liệu

| Tài liệu | Nội dung |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Kiến trúc module, luồng dữ liệu, lý do chọn công nghệ |
| [docs/DATABASE.md](docs/DATABASE.md) | Schema SQLite |
| [docs/BUILD.md](docs/BUILD.md) | Cài đặt, chạy local, build iOS/Android, phát hành |
| [docs/TEST_REPORT.md](docs/TEST_REPORT.md) | Báo cáo kiểm thử |
| [docs/FEATURES.md](docs/FEATURES.md) | Tính năng đã hoàn thiện / chưa hoàn thiện |

## Cấu trúc thư mục

```
src/
  app/                 màn hình (Expo Router): Thư viện, Nhập, Xử lý, Chi tiết sách, Mục lục,
                       Chỉnh sửa chương, Dấu trang, OCR, Đọc, Cài đặt
  core/                logic thuần TypeScript (không phụ thuộc React Native) — có unit test
    pdf/layout.ts        dựng dòng từ text run của pdf.js, nhận diện 2 cột
    text/                Unicode/NFC tiếng Việt, bỏ header/footer, ghép đoạn
    chapters/            nhận diện chương, số (Ả Rập/La Mã/Hán/chữ Việt), thao tác gộp/tách
    formats/             EPUB, DOCX, TXT, HTML, giải mã UTF-8/UTF-16
    pipeline.ts          trang → đoạn → chương
  engines/             PDF Engine (pdf.js trong WebView ẩn) + OCR (tesseract.js)
  reader/              Reader Engine: runtime trong WebView, cài đặt, giao diện tuỳ chỉnh
  services/            nhập/xử lý sách, OCR, chỉnh sửa chương
  storage/             SQLite (migrations, repositories), lưu tệp
  stores/              Zustand
  ui/                  design system, bìa sách, mục lục
scripts/build-runtimes.mjs  đóng gói runtime WebView + pdf.js thành module TS (offline)
tests/                 unit, integration (PDF thật + SQLite), browser (Chrome)
```

Chỉ dùng ebook bạn sở hữu hoặc có quyền sử dụng.
