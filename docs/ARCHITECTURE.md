# Kiến trúc hệ thống

## Tổng quan

```mermaid
flowchart LR
  subgraph UI["UI (Expo Router screens)"]
    Lib[Library] --> Imp[Import] --> Proc[Processing]
    Lib --> Detail[Book Detail] --> TOC & Edit[Edit Chapters] & BM[Bookmarks] & OCRs[OCR Review]
    Lib --> Reader
  end
  subgraph Services
    PS[processing.ts<br/>queue · import · OCR · redetect]
    CE[chapterEdit.ts]
  end
  subgraph Engines
    PE[PDF Engine<br/>pdf.js in hidden WebView]
    OE[OCR Engine<br/>tesseract.js in same WebView]
    RE[Reader Engine<br/>runtime in reader WebView]
  end
  subgraph Core["core (pure TS)"]
    LY[Layout] --> CL[Cleanup] --> CD[Chapter Detection]
    FM[EPUB/DOCX/TXT]
  end
  subgraph Storage
    DB[(SQLite WAL)]
    FS[(Document dir:<br/>books/, covers/)]
  end
  Proc --> PS --> PE & OE
  PS --> Core --> DB
  PS --> FS
  Reader <--> RE
  Reader --> DB
  Edit --> CE --> DB
```

## Lựa chọn công nghệ

| Hạng mục | Chọn | Lý do |
| --- | --- | --- |
| App | React Native 0.88 + **Expo SDK 58**, TypeScript strict | Một codebase iOS/Android, build cloud bằng EAS, chạy thử ngay bằng Expo Go |
| Điều hướng | **Expo Router** (stack) | Theo yêu cầu; route = file |
| State | **Zustand** | Nhẹ; store chỉ là cache, dữ liệu thật nằm ở SQLite |
| CSDL | **expo-sqlite** (WAL, `busy_timeout`) | Ghi nguyên tử, không mất tiến độ khi app bị tắt đột ngột |
| PDF | **pdf.js 3.11 (legacy)** chạy trong **WebView ẩn** | Thư viện trích xuất PDF tốt nhất cho JS; WebView có `atob`, `canvas`, thread riêng; chạy offline vì pdf.js + worker + CMap CJK được nhúng thẳng vào bundle |
| OCR | **tesseract.js 5** (vie + eng) trong cùng WebView | Không cần native module; hỗ trợ tiếng Việt |
| Hiển thị truyện | **WebView + CSS multi-column** | Lựa chọn quan trọng nhất, xem bên dưới |
| Backend | Không dùng | App cá nhân, offline; schema sẵn sàng để thêm đồng bộ sau |

### Vì sao Reader dùng WebView thay vì `<Text>` của React Native

1. **Copy văn bản đúng chuẩn hệ điều hành**: `<Text selectable>` trên iOS chỉ cho chép *cả khối*, không bôi đen một phần.
   WebView (WKWebView / Android WebView) cho thao tác chọn gốc: tay cầm chọn, *Chọn tất cả*, *Sao chép*, giữ nguyên dấu tiếng Việt và xuống dòng.
2. **Phân trang chính xác theo màn hình**: CSS columns chia nội dung đúng chiều cao vùng đọc, không bao giờ cắt ngang một dòng
   (kiểm chứng bằng test đo từng line box), `orphans/widows` tránh dòng mồ côi. Đổi phông/cỡ chữ/lề → trình duyệt dàn trang lại tức thì.
3. **Typography tốt**: căn đều + gạch nối, letter-spacing, line-height, font hệ thống có đủ dấu tiếng Việt.

## Các module

| Module | Vị trí | Trách nhiệm |
| --- | --- | --- |
| **PDF Parser** | `engines/webview/runtime/pdfEngine.js`, `engines/pdf/PdfEngineClient.ts` | Nhận file theo từng khối base64 (bộ nhớ có giới hạn), mở PDF, đọc metadata + outline (bookmark), trích text run theo lô 20 trang, render trang (bìa/OCR). Báo lỗi rõ: PDF có mật khẩu, PDF hỏng |
| **Layout** | `core/pdf/layout.ts` | Ghép text run thành dòng (chèn khoảng trắng theo khoảng cách), phát hiện **2 cột** bằng khe trống dọc, đọc cột trái → cột phải, tiêu đề tràn cả trang tách băng |
| **Text Cleanup** | `core/text/cleanup.ts`, `unicode.ts` | NFC, dấu thanh tách rời, ký tự ẩn, ligature; bỏ **số trang**, **header/footer lặp** (toàn cục và theo đoạn trang), giữ lần xuất hiện đầu của tiêu đề chương; **ghép đoạn** theo hình học (thụt dòng, khoảng cách dòng, dòng kết thúc sớm = từ đầu dòng sau có vừa không), qua cả ranh giới trang/cột; sửa gạch nối tiếng Anh; nhận diện bảng mã TCVN3/VNI cũ để cảnh báo |
| **Chapter Detection** | `core/chapters/*` | Ưu tiên: bookmark PDF / mục lục EPUB → mẫu tiêu đề (`Chương 1`, `Chương 001: …`, `Chapter IV`, `第001章`, `Quyển 1 – Chương 1`, `Hồi thứ nhất`, `Lời mở đầu`…) → heading của EPUB/DOCX → số trơn tăng dần → tự chia phần. Bỏ trang mục lục có sẵn, gộp dòng tên chương xuống dòng, gắn nhãn quyển, cảnh báo nhảy số/trùng số. Không bao giờ bỏ chữ: phần trước chương đầu thành "Mở đầu" |
| **OCR Engine** | `pdfEngine.js` (`ocr`), `services/processing.ts` | Render trang ~1800px → tesseract.js; lưu độ tin cậy từng trang; trang < 30% bị loại mặc định; người dùng xem/sửa trước khi lưu |
| **Formats** | `core/formats/*` | EPUB (OPF, spine, NCX/nav, anchor `#fragment`), DOCX (style Heading/outline level, tiêu đề localized), TXT (UTF-8/BOM/UTF-16, fallback cp1252 + cảnh báo) |
| **Reader Engine** | `reader/runtime/readerRuntime.js`, `app/reader/[id].tsx` | Hai chế độ, vuốt/chạm cạnh lật trang có hiệu ứng, cuộn dọc tự nối chương (giữ tối đa 3 chương trong DOM), anchor vị trí `{chương, đoạn, ký tự}`, highlight, lấy vùng chọn |
| **Pagination Engine** | `readerRuntime.js` (`layout`, `countPages`, `pageOfRect`, `goToAnchor`) | Cột CSS = trang; đếm trang bằng marker cuối; ánh xạ anchor ↔ trang cho cả LTR và RTL |
| **Library Management** | `app/index.tsx`, `stores`, `BooksRepo` | Danh sách, tìm kiếm bỏ dấu, sắp xếp, lọc, kệ Yêu thích / Mới thêm, Đọc tiếp |
| **Bookmark Management** | `BookmarksRepo`, `app/book/[id]/bookmarks.tsx` | Dấu trang + highlight + ghi chú; tự di chuyển theo văn bản khi gộp/tách chương; định vị lại theo trích đoạn khi nhận diện lại |
| **Reading Progress** | `ProgressRepo`, reader | Lưu sau 0,5 s khi dừng lật/cuộn và ngay khi app vào nền; % theo ký tự toàn sách |
| **Settings** | `reader/settings.ts`, `useSettings` | Lưu SQLite, áp dụng trực tiếp không tải lại trang |
| **Storage Layer** | `storage/db.ts`, `repositories.ts`, `files.ts` | Migration theo `user_version`, mọi SQL tập trung một chỗ; file sách được sao chép vào thư mục app (đường dẫn tương đối) |
| **Web Import** | `core/web/extract.ts`, `services/webImport.ts`, `services/webBooks.ts` | Phân tích link chương (mẫu `{n}`), trích nội dung chương từ HTML, tải qua proxy (cách phụ), lưu sách định dạng `web` (số chương nguồn lưu ở `start_page`) và nối chương mới |
| **Lấy truyện (dấu trang Safari)** | `grabber/grabber.ts` → `public/grabber.js`, `core/web/package.ts`, `core/web/bookmarklet.ts`, `ui/GrabberGuide.tsx` | Chạy ngay trên trang truyện (cùng origin, không proxy): tải chương bằng `fetch` có cookie, trang chữ-bằng-JS thì đọc qua iframe ẩn; xuất gói `.novel.json` (`type: novel-reader-web`, mẫu link nguồn, danh sách chương). App nhập gói qua bộ chọn tệp: tạo sách mới hoặc nối các chương sau chương nguồn cuối cùng. Cần tệp trung gian vì bản PWA ở màn hình chính có bộ nhớ riêng, tách khỏi Safari |
| **Thuần Việt** | `core/text/thuanViet.ts`, `services/thuanViet.ts`, `reader/ThuanVietPanel.tsx` | Chuyển convert → tiếng Việt tự nhiên khi hiển thị (không sửa dữ liệu): từ điển có sẵn < từ điển chung < từ điển của truyện, cụm dài khớp trước, giữ hoa/thường, chỉ khớp nguyên từ, vài luật ngữ pháp (“X đạo:” → “X nói:”, “phi thường + tính từ”, thán từ). Có thêm luật trật tự từ (“X đích Y”, lượng từ, “cái kia + danh từ”) |
| **Dịch mượt (Gemini)** | `services/gemini.ts`, `reader/GeminiSection.tsx`, `PolishedRepo` | Gọi Gemini API trực tiếp bằng khoá miễn phí của người dùng (header `x-goog-api-key`), tự chọn model Gemma (mặc định, lời nhắc đặt trong tin nhắn) / Flash / Flash-Lite mới nhất qua `models.list`, đoạn đánh số `[n]` để khớp bản gốc, prompt kèm 4 ví dụ mẫu, giữ nguyên xưng hô của bản convert (ta, ngươi, hắn, nàng… — không đổi sang tôi/bạn), dùng từ điển riêng của truyện làm bảng tên; lưu vào bảng `polished`; 429 theo ngày → báo hết lượt, theo phút → chờ và thử lại |

## Luồng nhập PDF

1. Chọn file (nhiều file) → sao chép vào `documents/books/<id>.pdf`, tính MD5 để phát hiện trùng.
2. Hàng đợi xử lý (một sách mỗi lần) → mở WebView engine (tự giải phóng sau 45 s rảnh).
3. Đọc metadata, outline, render bìa trang 1.
4. Trích xuất theo lô 20 trang → dựng dòng → lưu `raw_pages` (nếu app bị tắt, lần sau **tiếp tục từ trang đã lưu**).
5. Nếu > 50% trang không có lớp chữ → trạng thái **Cần OCR**.
6. Cleanup + nhận diện chương → ghi `chapters` trong một transaction → **Sẵn sàng**.
7. Mở sách sau này chỉ đọc từ SQLite — **không parse lại PDF**.

## Hiệu năng

- Chỉ nạp **một chương** (lật trang) hoặc tối đa **3 chương** (cuộn) vào giao diện; danh sách chương lấy cột metadata (không lấy nội dung).
- Mục lục dùng `FlatList` với `getItemLayout` → mượt với hàng nghìn chương.
- 1.185 trang PDF: trích xuất ~2,4 s (Node), pipeline làm sạch + tách chương ~0,14 s; chương 3.000 đoạn: tải + nhảy vị trí ~0,5 s trong Chrome.
- File lớn được truyền vào WebView theo khối 512 KB, không đọc cả file vào một chuỗi.
