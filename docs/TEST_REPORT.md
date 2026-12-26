# Báo cáo kiểm thử

Ngày chạy: 01/12/2026 · Expo SDK 58 · React Native 0.88 · Node 22 · Chrome (Playwright 1.63)

## Tổng hợp

| Bộ kiểm tra | Lệnh | Kết quả |
| --- | --- | --- |
| TypeScript strict | `npm run typecheck` | ✅ 0 lỗi (app + tests) |
| ESLint (expo + react-hooks/React Compiler rules) | `npx expo lint` | ✅ 0 lỗi, 0 cảnh báo |
| Unit test engine (`tests/core.test.ts`) | `npm test` | ✅ 54/54 |
| PDF thật end-to-end (`tests/pdf.integration.test.ts`) | `npm test` | ✅ 13/13 |
| Ứng dụng + SQLite + dịch vụ (`tests/app.integration.test.ts`) | `npm test` | ✅ 13/13 |
| Sao chép khoảng chương (`tests/copyRange.test.ts`) | `npm test` | ✅ 3/3 |
| Trích nội dung trang web (`tests/webExtract.test.ts`) | `npm test` | ✅ 22/22 |
| Nhập từ link + gói .novel.json (`tests/webImport.integration.test.ts`) | `npm test` | ✅ 11/11 |
| Thuần Việt — bộ chuyển: khớp dài nhất, ưu tiên lớp, ngữ cảnh, kiểu chuyển, dấu câu, Unicode, chữ Hán, ánh xạ chọn chữ, chương lớn (`tests/thuanViet.test.ts`) | `npm test` | ✅ 21/21 |
| Từ điển — 4 định dạng tệp, trùng/xung đột, vô hiệu bộ đệm, di chuyển dữ liệu cũ, lưu sau khởi động lại, nhập/xuất, sao lưu (`tests/dictionary.integration.test.ts`) | `npm test` | ✅ 13/13 |
| Nhập thêm chương: ghép theo số chương, chương thiếu, thay chương trùng, đọc tệp TXT thật vào sách đã lưu (`tests/appendChapters.test.ts`) | `npm test` | ✅ 7/7 |
| Dịch mượt Gemini, API giả lập (`tests/gemini.test.ts`) | `npm test` | ✅ 11/11 |
| Dịch mượt: máy chủ quá tải → thử lại, đổi model (`tests/geminiJob.integration.test.ts`) | `npm test` | ✅ 2/2 |
| Runtime đọc truyện trong Chrome (`tests/browser/reader.browser.mjs`) | `npm run test:browser` | ✅ 17/17 |
| Bản web end-to-end trong Chrome giả lập iPhone (`tests/browser/web-app.e2e.mjs`) | `node tests/browser/web-app.e2e.mjs` | ✅ 20/20 |
| Dấu trang “Lấy truyện” trên trang truyện giả lập + nhập gói vào app (`tests/browser/grabber.e2e.mjs`) | `npm run test:grabber` | ✅ 11/11 |
| Bộ lọc kiểu “chế độ đọc” của Lấy truyện trên 10 bố cục trang (`tests/browser/grabber-extract.browser.mjs`) | `node tests/browser/grabber-extract.browser.mjs` | ✅ 11/11 |
| Đóng gói Metro → Hermes bytecode iOS + Android | `npx expo export -p ios -p android` | ✅ iOS 9,4 MB · Android 9,6 MB |
| expo-doctor | `npx expo-doctor` | 18/20 (2 mục cần mạng tới exp.host, không phải lỗi dự án) |

**Tổng: 229 test tự động (171 Jest + 17 runtime đọc + 20 end-to-end bản web + 11 end-to-end Lấy truyện + 10 bố cục trang), tất cả đạt.**

Bản web được kiểm tra đúng như GitHub Pages phục vụ (đường dẫn `/Myreading/`, trang 404 dự phòng): mở trang gốc → thư viện trống,
nhập PDF qua hộp chọn tệp, xử lý, mở sách, chạm cạnh lật trang, mục lục, chuyển cuộn dọc, tải lại trang vẫn đúng vị trí,
sao chép chương vào clipboard, mở lại đường dẫn sâu, xoá sách có xác nhận.

Đợt 2 (01/12): kiểm thử chặt hơn (mỗi đoạn văn phải là một đoạn duy nhất) phát hiện và đã sửa: dòng bắt đầu bằng “(” bị tách đoạn nhầm;
ước lượng dòng kết thúc sớm quá nhạy với chữ rộng; nhận nhầm khe cột ở trang cuối chương có cột phải ngắn.

Đợt 3 (01/12): dấu trang “Lấy truyện” được kiểm tra trên một trang truyện giả lập ở origin khác: sao chép mã từ màn hình Nhập, chạy trên trang chương,
tải 6 chương (3 chương hiển thị chữ bằng JavaScript → đọc qua trang ẩn), tự dừng ở chương cuối (404), tải tệp `.novel.json`, nhập vào app, mở đọc;
lần sau lấy chương 7–10 → app chỉ nối thêm 9–10. Phát hiện và đã sửa: trang chữ-bằng-JS bị lấy nhầm dòng breadcrumb làm nội dung.

Đợt 4 (05/12, từ phản hồi dùng thật): chương bị lấy thành breadcrumb + thanh công cụ (“Màu nền Font chữ Chiều cao dòng”, `&rsaquo;` không giải mã), thiếu tên chương, tên chương lặp trong nội dung.
Đã sửa: giải mã đủ thực thể HTML (kể cả mã hoá kép `&amp;rsaquo;`); lọc breadcrumb/thanh công cụ/điều hướng/dòng thông tin; bỏ tên chương và tên truyện lặp trong nội dung;
chọn tên chương theo đúng số chương trong link (ưu tiên tên có phần tên riêng, lấy từ thẻ tiêu đề trang nếu cần); chỉ nhận chương có nội dung thật (≥ 400 ký tự văn bản dài) —
trang rỗng thì thử lại chậm hơn và đọc trang đã hiển thị, vẫn rỗng thì dừng ở chương đó thay vì lưu rác. Khi nhập gói: lọc lại, bỏ qua chương rỗng, sửa các chương lỗi đã lưu trước đó, chèn chương còn thiếu đúng vị trí. Trang giả lập trong test e2e mô phỏng đúng trang trong ảnh chụp.

Đợt 5 (05/12): báo “lỗi mạng” liên tục trên xtruyen.vn (không truy cập được trang này từ môi trường build để kiểm tra trực tiếp). Đã thêm: khi trang chặn tải trực tiếp (HTTP 403/429/503 hoặc lỗi mạng)
công cụ mở từng chương trong khung ẩn như một lượt xem trang bình thường và tự chuyển sang chế độ này; tôn trọng Retry-After; báo đúng mã lỗi và có nút sao chép chi tiết lỗi.
Test e2e: trang trả 403 cho yêu cầu script (vẫn lấy đủ chương), trang chặn hết (hiện “HTTP 403” và báo cáo sao chép được).

Đợt 6 (05/12): chỉ lấy được nửa chương, nửa sau là chữ của trình đọc TTS/bình luận (“Đang tải bình luận…”, “⚙️ CÀI ĐẶT TRÌNH ĐỌC TTS”, “1.0x”…).
Đã sửa: trước khi tải, so sánh trang do máy chủ gửi với trang trình duyệt hiển thị — nếu máy chủ chỉ gửi một phần, đọc mọi chương dưới dạng trang đã hiển thị và chờ đến khi chữ ngừng tăng;
bỏ các khối tiện ích theo tên lớp (bình luận, TTS, cài đặt, quảng cáo…), dòng “Đang tải…”, dòng mở đầu bằng biểu tượng cảm xúc, phần đuôi rác; khi nhập gói, chương đã lưu bị thiếu được thay bằng bản đầy đủ hơn.
Test e2e: trang gửi nửa chương + script thêm phần còn lại theo từng bước + khối TTS → gói chứa đủ chương, sạch.

Đợt 7 (05/12): theo yêu cầu, bỏ chế độ “mở từng trang” và bước kiểm tra trước (chậm, chỉ cần cho xtruyen.vn) — Lấy truyện tải nhanh như trước (3 chương/lượt), vẫn giữ chọn đúng tên chương và lọc rác.
Sửa màn hình đen khi bấm Nhập ebook sau khi app được cập nhật (bản cũ trong bộ nhớ đệm gọi tệp màn hình đã bị xoá): giữ tệp của bản trước, service worker bỏ qua bộ nhớ đệm HTTP khi mở trang,
tự tải lại một lần khi thiếu tệp, màn hình lỗi chung có nút Tải lại app / Thử lại. Test e2e: chặn tệp màn hình Nhập ebook lần đầu → app tự tải lại và mở được.

Đợt 8 (05/12): apptruyenchu.app báo HTTP 500 cho chương 2, 3 — link mỗi chương có tên riêng (…/chuong-2-ten-chuong) nên không đoán được.
Đã sửa: nhận ra kiểu link này và đi theo nút “Chương sau” của từng trang; mẫu link lưu bỏ phần tên (khoá ổn định để nối truyện); nhớ link thật của chương kế tiếp cho nút “Mở chương … trên Safari”.
Test e2e: trang giả lập link có tên chương, link sai trả HTTP 500 → lấy đủ 1–4, dừng khi hết nút Chương sau, lấy khoảng 2–3 từ chương 1.

Đợt 9 (06/12): truyendich.us — chương 1–12 lấy được, 13–15 báo “trang không có nội dung chương” dù trang có chữ (kiểm tra lại từ ngoài: chương 13 có nội dung) → trang giới hạn tốc độ.
Đã sửa: khi trang trả trang trống/HTTP lỗi, chờ tăng dần (3, 8, 15, 30 giây) rồi thử lại, và tải từng chương một, chậm hơn, cho 15 chương tiếp theo rồi tăng tốc lại; báo cáo lỗi kèm tiêu đề và đoạn chữ của trang nhận được.
Test e2e: trang trả 5 trang trống sau 4 yêu cầu nhanh → vẫn lấy đủ 8 chương.

Đợt 10 (07/12): bỏ biên tập AI (Claude API) theo yêu cầu, thay bằng Thuần Việt offline miễn phí. 6 test đơn vị + 1 test end-to-end: bật trong trình đọc → chữ đổi ngay (“nữ nhân” → “phụ nữ”, “gật gật đầu, kỳ thật” → “gật đầu, thật ra”), thêm từ điển riêng → áp dụng ngay, không có yêu cầu mạng nào, tắt → về bản gốc.
Thêm luật trật tự từ offline (3 test) và Dịch mượt bằng Gemini: 4 test đơn vị (chọn model, khoá ở header không nằm trong URL, giữ thứ tự đoạn, hết lượt ngày / bộ lọc / thiếu đoạn / khoá sai) + 1 test end-to-end (nhập khoá → dịch chương với API giả lập → hiện bản dịch → tắt hiển thị).

Đợt 11 (07/12): Gemini gộp 2–3 chương mỗi lượt theo độ dài (3 test: chia nhóm, 1 yêu cầu cho 3 chương, chương thiếu đoạn được dịch lại riêng).
metruyenchu.com.vn: đoạn bị đảo thứ tự khi lấy (chống sao chép). Đã sửa: đọc trang theo thứ tự hiển thị trên màn hình (sắp anh em theo vị trí, bỏ chữ ẩn); nếu mã nguồn khác thứ tự hiển thị thì đọc mọi chương dưới dạng trang đã hiển thị.
Test e2e: đoạn xáo trộn trong mã nguồn + CSS order + đoạn mồi ẩn → gói đúng thứ tự, không có đoạn mồi.
Lỗi do chính bản này gây ra (phản hồi dùng thật: “đảo tùm lum”): sắp đoạn theo vị trí trên màn hình làm đảo đoạn ở trang trình bày theo cột/lật ngang, và kéo cả truyện sang chế độ đọc trang. Đã sửa: chỉ đảo lại khi trang dùng CSS `order` trong flex/grid, không bao giờ sắp theo vị trí. Thêm test e2e trang chia cột (test này hỏng ở bản lỗi, đạt ở bản sửa).
Đợt 12 (07/12, metruyenchu.co vẫn đảo đoạn): mã nguồn trang đúng thứ tự (đã kiểm tra), chính trang đang mở bị script chống sao chép xáo trộn; bản trước lấy chương đang mở từ trang hiển thị và còn chuyển cả truyện sang đọc trang hiển thị.
Đã sửa: mọi chương (kể cả chương đang mở) đều lấy từ mã nguồn trang; bỏ chế độ đọc trang hiển thị; chỉ dùng trang hiển thị khi mã nguồn không có chữ. Test e2e mô phỏng đúng kiểu xáo trộn này (hỏng ở bản cũ, đạt ở bản mới).

Đợt 13 (07/12): theo yêu cầu, khôi phục nguyên cách lấy truyện của bản đầu tiên (commit 3ac453c): `src/grabber/grabber.ts` và bộ trích chương gốc `src/grabber/extractV1.ts`, cùng bộ test e2e gốc (6 test; đoạn mẫu dài hơn vì app chỉ nhận chương ≥ 400 ký tự). Phía app giữ nguyên: khi nhập gói vẫn lọc rác, bỏ chương rỗng, sửa chương lỗi/đảo đoạn.
Mất đoạn đầu của chương đang mở (metruyenchu.co): bản đầu lấy chương đang mở từ trang hiển thị, nơi script của trang đã dời đoạn đầu. Sửa riêng chỗ này: chương đang mở cũng tải từ mã nguồn (trang hiển thị chỉ là dự phòng); nhập lại gói sẽ bổ sung đoạn bị thiếu. Test e2e (hỏng ở bản trước, đạt ở bản sửa) + test tích hợp.

Đợt 14 (07/12): viết lại Lấy truyện theo yêu cầu (“lấy text nhanh, không quảng cáo, nội dung thừa”). Mọi chương (kể cả chương đang mở) tải từ mã nguồn trang, 3 chương/lượt; bộ lọc kiểu chế độ đọc dùng DOMParser của trình duyệt: bỏ quảng cáo, bình luận, menu, đường dẫn, truyện liên quan, thanh công cụ, chữ ẩn, dòng ghi tên web; chọn khối nhiều chữ truyện, ít link nhất (gộp khi chữ bị quảng cáo chia đôi, không gộp sidebar); giữ ngắt đoạn khi bỏ quảng cáo chen giữa; tên chương theo số trong link; trang có tên chương trong link → đi theo nút Chương sau; trang hiện chữ bằng JS → đọc khung ẩn; chương khoá → dừng và báo.
Test e2e trên trang giả lập “bẩn” (quảng cáo xen giữa, bình luận, menu, liên quan, dòng tên web, script xáo đoạn trang đang mở, chữ cách bằng <br>, chương hiện bằng JS), 38 chương tải trong vài giây, chương khoá, link có tên chương; 10 bố cục trang phổ biến.

Đợt 15 (07/12): Gemini hết lượt miễn phí nhanh → thêm lựa chọn model **Gemma** (mặc định; cùng khoá, nhiều lượt miễn phí/ngày hơn hẳn Flash), Flash, Flash-Lite. Gemma: tự chọn bản lớn nhất, mới nhất; lời nhắc đặt vào tin nhắn (Gemma không nhận chỉ dẫn hệ thống riêng); nhóm chương nhỏ hơn (≤ 14.000 chữ) vì giới hạn token/phút thấp hơn. Test: chọn model Gemma, lời nhắc trong tin nhắn; e2e mặc định dùng gemma-4-31b-it.
Phản hồi dùng thật: Gemma “đứng” — Gemma 4 trên Gemini API luôn tự suy nghĩ trước khi trả lời nên rất chậm, app không hiện gì trong lúc chờ. Đã sửa: nhận câu trả lời dạng luồng (SSE) và hiện tiến độ (“đang suy nghĩ”, “đang viết … ký tự”, “đang chờ … giây”); quá 2,5 phút không có dữ liệu thì dừng và báo; yêu cầu Gemma 4 nghĩ ít (`thinkingLevel: low`, bị từ chối thì gửi lại không có); chọn bản Gemma nhanh (26b-a4b); Gemma dịch 1 chương/lượt, đoạn ≤ 7.000 chữ. Test: luồng SSE (Node + trình duyệt), bỏ phần suy nghĩ, tiến độ, thử lại khi bị từ chối thinkingLevel.
Phản hồi dùng thật: lỗi 503 (máy chủ Google quá tải, hay gặp với Gemma miễn phí). Đã sửa: chờ 5/15/30/45 giây và thử lại, hiện “Máy chủ Google đang quá tải — thử lại sau … giây”; vẫn quá tải thì tự đổi sang model kế tiếp (Gemma bản khác → Flash-Lite) và dịch tiếp chính chương đó; hết lượt ngày của một model cũng tự đổi; tất cả đều quá tải thì báo rõ. Test tích hợp: model đầu quá tải → thử lại → đổi model → xong; mọi model quá tải → báo lỗi rõ.

Đợt 3 (01/12): nhập từ link (8 test trích nội dung + 5 test tích hợp với website giả lập: proxy lỗi → proxy khác, dừng ở chương cuối, tải thêm, proxy riêng, huỷ bản biên tập khi sửa chương), biên tập AI (7 test: header gọi API từ trình duyệt, giữ thứ tự đoạn, lỗi khoá/hết tiền, tự thử lại khi quá tải), và 2 test end-to-end trên bản web (nhập link → đọc; nhập khoá → biên tập → bật/tắt bản gốc).

## Cách kiểm thử

- **PDF thật**: `tests/fixtures/make_pdfs.py` sinh bộ PDF bằng reportlab (font DejaVu có dấu tiếng Việt, font CID Trung Quốc,
  ảnh scan). Mỗi đoạn văn mang một mã duy nhất `(cXpY)`; test chứng minh **mỗi đoạn xuất hiện đúng một lần, đúng chương,
  đúng thứ tự, không bị dính vào đoạn khác**.
- PDF đi qua **đúng runtime chạy trong WebView của app** (`pdfEngine.js` + pdf.js), chạy trong Node.
- Tầng ứng dụng dùng **SQLite thật** (`node:sqlite`) và file system thật (thư mục tạm); "tắt app" = nạp lại toàn bộ module với cùng tệp CSDL.
- Runtime đọc truyện chạy trong **Chrome thật** khung 390×844 có cảm ứng (giống iPhone), mô phỏng cầu nối React Native.

## Đối chiếu 14 trường hợp yêu cầu

| # | Trường hợp | Test | Kết quả |
| --- | --- | --- | --- |
| 1 | PDF có text layer | `vi_text.pdf` – 8 chương “Chương N: Tên”, tên chương, số chương | ✅ |
| 2 | PDF scan hình ảnh | `scanned.pdf` → trạng thái *Cần OCR*; OCR lỗi → báo nguyên nhân, **không tạo nội dung**; kết quả OCR đã duyệt → chương; loại trang hỏng | ✅ (luồng OCR thật trên máy: xem giới hạn) |
| 3 | PDF hàng trăm trang | `hundreds.pdf` – 224 trang, 60 chương “Chương 001”, 1.800 đoạn | ✅ |
| 4 | PDF hàng nghìn trang | `thousands.pdf` – 1.185 trang, 400 chương: trích xuất 2,4 s, tách chương 0,14 s | ✅ |
| 5 | PDF nhiều chương | 400 chương; mục lục ảo hoá | ✅ |
| 6 | PDF không có tiêu đề chương rõ | `no_headings.pdf` → tự chia “Phần N” + cảnh báo, không mất đoạn; PDF dùng bookmark → chương theo bookmark | ✅ |
| 7 | PDF tiếng Việt có dấu | NFC, dấu tách rời, kiểm tra từ có dấu còn nguyên; phát hiện mã TCVN3 cũ | ✅ |
| 8 | PDF có header/footer | tên sách lặp đầu trang + “Trang N” bị loại; tiêu đề chương thật được giữ | ✅ |
| 9 | PDF nhiều cột | `two_columns.pdf` – đọc cột trái trước cột phải, tiêu đề tràn hai cột | ✅ |
| 10 | Nội dung bị ngắt dòng | ghép dòng trong đoạn, qua ranh giới trang/cột, sửa gạch nối “extraordi- nary” | ✅ |
| 11 | Chuyển đổi hai chế độ đọc | lật trang → cuộn → lật trang giữ vị trí (±1 đoạn đầu trang); đổi cỡ chữ giữ vị trí | ✅ |
| 12 | Copy đoạn văn dài | lấy vùng chọn → offset chính xác; chọn qua nhiều đoạn giữ dấu và xuống dòng; không lẫn tiêu đề/giao diện; highlight không làm đổi văn bản copy | ✅ |
| 13 | Đóng app và khôi phục vị trí | lưu tiến độ → khởi động lại → đúng chương/đoạn/ký tự/trang; import bị ngắt giữa chừng → **tiếp tục từ trang đã lưu**, đủ 1.800/1.800 đoạn | ✅ |
| 14 | Xoá và import lại | xoá sạch dòng CSDL + tệp; nhập lại bình thường; phát hiện nhập trùng + cho phép nhập bản thứ hai | ✅ |

## Các kiểm thử khác
- Nhận diện tiêu đề: 13 mẫu (Việt/Anh/Trung/La Mã/chữ số Việt), quyển + chương, “Lời mở đầu”, “Ngoại truyện”, không nhận nhầm câu văn bắt đầu bằng “Chương …”.
- Bỏ trang **mục lục có sẵn** trong PDF (không tạo chương rỗng), nhãn quyển, dòng tên chương nằm dòng dưới (“CHƯƠNG 1” / “TIÊN LỘ”), cảnh báo nhảy số chương.
- Gộp/tách/thêm/xoá chương: dấu trang & vị trí đọc đi theo văn bản; gộp giữ lại tiêu đề cũ thành đoạn văn (không mất chữ).
- Nhận diện lại chương: dấu trang được định vị lại theo trích đoạn.
- EPUB (NCX + anchor trong cùng tệp), DOCX (style Heading), TXT (UTF-8 BOM, UTF-16, cp1252 + cảnh báo, đoạn cách dòng trống / ngắt cứng).
- Runtime đọc: không dòng nào bị cắt giữa hai trang; vuốt trái/phải; chạm cạnh lật trang, chạm giữa hiện menu; cuộn dọc nối chương và chỉ giữ 3 chương trong DOM;
  hướng lật phải→trái; giao diện AMOLED; chương 3.000 đoạn (891 trang) tải + nhảy vị trí ~0,5 s.
- PDF hỏng → lỗi rõ “Tệp PDF bị hỏng hoặc không đúng định dạng”.

## Giới hạn của đợt kiểm thử này
- Môi trường build không có Xcode/Android SDK nên **chưa chạy trên iPhone/Android thật hay simulator**. Đã xác minh: typecheck, lint,
  bundle Hermes cho cả hai nền tảng, toàn bộ engine trong Node + Chrome. Cần thử trên máy thật theo checklist ở `docs/BUILD.md`.
- WebView trên iOS là WebKit, test chạy trên Chrome (Blink): CSS columns, `caretRangeFromPoint`, Selection API tương thích nhưng nên xác nhận trên iPhone.
- OCR thật (tesseract.js tải từ CDN, render canvas) không chạy được trong Node; mới kiểm tra luồng lỗi và luồng duyệt/lưu kết quả.
