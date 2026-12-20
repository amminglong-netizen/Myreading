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
- **Nhập từ link truyện** (ví dụ metruyenchu.co …/chuong-402): xem trước, chọn khoảng chương, tải về đọc offline; “Tải thêm chương mới” sau này. Trên iPhone (bản web) dùng **dấu trang Safari “Lấy truyện”**: mở trang chương trên Safari → bấm dấu trang → chọn khoảng chương → lưu tệp `.novel.json` → Nhập ebook trong app. Không cần proxy; lần sau nhập gói mới thì app tự nối chương mới vào cùng cuốn.
- **Nhập thêm chương**: thêm chương từ tệp khác vào truyện đang đọc (ví dụ chương 51–100), tự bỏ chương trùng, xếp theo số chương.
- **Thuần Việt** (miễn phí, offline): từ điển ~790 mục có sẵn (CC0) + từ điển của bạn; khớp cụm dài nhất, quy tắc ngữ cảnh, 4 kiểu chuyển (tự nhiên / giữ phong cách / sát nghĩa / linh hoạt theo thể loại); **chọn chữ khi đọc → “Sửa từ”** để sửa ngay; màn hình Từ điển (Cài đặt → Từ điển Thuần Việt) để tìm, thêm, sửa, tắt, nhập/xuất JSON·CSV·TSV·TXT, sao lưu. Bản gốc giữ nguyên. Chi tiết: [docs/DICTIONARY.md](docs/DICTIONARY.md).
- **Dịch mượt bằng Gemini** (khoá miễn phí của bạn): sắp xếp lại câu convert thành câu văn tự nhiên; bản dịch lưu trên máy để đọc offline; theo giới hạn lượt miễn phí mỗi ngày.
- **Dịch bằng Claude** (trang “Dịch truyện” trong app Claude, dùng gói Claude của bạn): mở tệp .novel.json, dịch 10/20/50 chương bằng Haiku, tải bản dịch về rồi nhập vào app — chương có bản dịch mượt ✦.
- PDF scan: tự phát hiện, OCR tiếng Việt/Anh (Tesseract), **kiểm tra & sửa kết quả trước khi lưu**; trang nhận dạng kém bị loại thay vì tạo nội dung sai.

## Dùng ngay trên iPhone (bản web)

Mở **https://amminglong-netizen.github.io/Myreading/** bằng Safari → nút Chia sẻ → **Thêm vào MH chính**.
App chạy toàn màn hình như ứng dụng thật, sách và tiến độ lưu ngay trong máy (IndexedDB), đọc được khi không có mạng.

> Nên mở từ biểu tượng trên màn hình chính: Safari có thể xoá dữ liệu của trang web không được dùng trong 7 ngày,
> còn ứng dụng đã thêm vào màn hình chính thì không bị.

Bản web dùng chung toàn bộ mã với bản iOS/Android (engine PDF, nhận diện chương, trình đọc). Cập nhật bản web: `npm run build:web` rồi commit thư mục `web/`.

## Chạy bản native (Expo)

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
node tests/browser/web-app.e2e.mjs   # 14 test end-to-end bản web (sau npm run build:web)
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
scripts/build-web.mjs       build bản web cho GitHub Pages → web/ (+ index.html, 404.html ở gốc repo)
web/                   bản web đã build (GitHub Pages phục vụ)
public/                index.html, manifest, service worker, icon cho bản web
tests/                 unit, integration (PDF thật + SQLite), browser (Chrome)
```

Chỉ dùng ebook bạn sở hữu hoặc có quyền sử dụng.
