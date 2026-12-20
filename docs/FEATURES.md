# Tính năng

## Đã hoàn thiện

**Nhập ebook**
- Chọn nhiều tệp từ Files (iOS) / bộ nhớ (Android); PDF, EPUB, TXT, DOCX.
- Sao chép vào app để đọc offline; hiển thị tên, dung lượng, số trang; phát hiện nhập trùng (MD5).
- Hàng đợi xử lý có tiến độ từng trang, huỷ, thử lại, tự tiếp tục sau khi app bị tắt.
- Xoá sách (kèm tệp), nhập lại từ tệp gốc, nhận diện lại chương từ văn bản đã lưu.

**PDF Parsing**
- Trích xuất văn bản (pdf.js, offline, có CMap CJK), metadata tên/tác giả, bìa từ trang 1, bookmark PDF.
- Dựng dòng, phát hiện 2 cột, bỏ header/footer/số trang, ghép đoạn qua trang, sửa gạch nối, NFC tiếng Việt.
- Nhận diện chương: Chương/Chapter/第…章/Hồi/Quyển–Chương/Lời mở đầu…, số Ả Rập/La Mã/Hán/chữ Việt, bookmark PDF, số trơn, tự chia phần.
- Báo lỗi rõ: PDF mật khẩu, PDF hỏng, tệp rỗng, bảng mã tiếng Việt cũ (TCVN3/VNI).

**PDF scan / OCR**
- Tự phát hiện PDF không có lớp chữ; OCR Việt + Anh / chỉ Việt / chỉ Anh; giữ thứ tự trang.
- Màn hình kiểm tra: độ tin cậy từng trang, sửa chữ, bật/tắt trang; trang kém bị loại mặc định; không lưu nếu không còn trang hợp lệ.
- OCR riêng các trang thiếu chữ trong PDF hỗn hợp.

**Đọc**
- Lật trang (phân trang theo màn hình, tự dàn lại khi đổi chữ/xoay máy, vuốt có hiệu ứng, chạm cạnh, hướng trái→phải / phải→trái).
- Cuộn dọc (tải dần, tự sang chương sau/trước, giữ tối đa 3 chương trong bộ nhớ).
- Chuyển chế độ giữ nguyên vị trí; khôi phục vị trí chính xác đến ký tự.
- Thanh đọc: tên truyện, tên chương, trang x/y, % toàn sách, chương trước/sau, mục lục, giao diện, dấu trang, sao chép.
- Giữ màn hình sáng khi đọc (tuỳ chọn).

**Copy**
- Chọn văn bản gốc của iOS/Android (một phần, Chọn tất cả, Sao chép) — không chặn.
- Thanh nổi Sao chép / Đánh dấu khi đang chọn; Sao chép chương; sao chép 5 / 10 / 20 chương (hiện rõ “Chương 63–72”) hoặc chọn khoảng “từ chương … đến chương …” (giới hạn 500.000 ký tự).
- Giữ dấu tiếng Việt và xuống dòng; không lẫn thành phần giao diện.

**Tuỳ chỉnh**: 6 phông hệ thống có đủ dấu, cỡ chữ 12–36, độ đậm 300–700, giãn dòng, giãn chữ, cách đoạn, căn trái/đều, thụt đầu dòng, lề ngang/dọc, 4 giao diện, khôi phục mặc định. Lưu trên máy.

**Thư viện**: bìa, tên, tác giả, số chương, số trang, tiến độ, lần đọc gần nhất; tìm kiếm không dấu; sắp xếp đọc gần đây / mới thêm / tên; lọc tất cả / đang đọc / chưa đọc / đã xong / yêu thích; Đọc tiếp; kệ Yêu thích & Mới thêm; sửa tên + tác giả.

**Mục lục & chỉnh sửa chương**: danh sách ảo hoá (hàng nghìn chương), tìm theo tên/số, đã đọc/chưa đọc, chương hiện tại; đổi tên, gộp, tách tại đoạn bất kỳ, thêm chương thủ công, xoá ranh giới sai (không mất chữ), xoá cả nội dung (xác nhận).

**Dấu trang & tiến độ**: dấu trang, highlight, ghi chú, sao chép trích đoạn, nhảy tới vị trí; lưu chương/đoạn/ký tự/trang/offset cuộn/%/thời điểm; ghi SQLite WAL, lưu ngay khi app vào nền.

**Dấu trang Safari “Lấy truyện”** (cách chính trên iPhone; viết lại 07/12: tải nhanh 3 chương/lượt từ mã nguồn trang, bộ lọc kiểu chế độ đọc chỉ giữ chữ truyện — bỏ quảng cáo, bình luận, menu, link liên quan, chữ ẩn, dòng ghi tên web): công cụ chạy ngay trên trang truyện nên tải chương bằng chính Safari của bạn (không proxy, giữ đăng nhập/cookie của trang); 3 chương/lượt, thử lại khi lỗi, tự dừng khi hết chương; trang hiển thị chữ bằng JavaScript thì đọc qua trang ẩn; kết quả là tệp `.novel.json` (Chia sẻ → Lưu vào Tệp, hoặc Tải xuống) → Nhập ebook → Chọn tệp. Gói cùng truyện nhập sau chỉ nối thêm chương mới, đồng thời **sửa các chương đã lưu bị lỗi** (rỗng, toàn menu trang, thiếu tên) và chèn chương còn thiếu vào đúng chỗ. Chỉ nhận chương có nội dung thật: lọc breadcrumb, thanh công cụ, nút chuyển chương, tên truyện/tên chương lặp; chương rỗng (bị chặn, VIP) thì dừng và báo số chương để lấy lại. Lỗi luôn kèm lý do cụ thể (mã HTTP…) và nút **Sao chép chi tiết lỗi**; bỏ khối bình luận/trình đọc TTS/cài đặt khỏi nội dung. Nhập lại gói sẽ thay chương thiếu bằng bản đầy đủ hơn. Mọi chương (kể cả chương đang mở) lấy từ mã nguồn trang — không bị script chống sao chép xáo trộn đoạn trên trang đang mở; chỉ khi mã nguồn không có chữ mới đọc trang hiển thị (bỏ chữ ẩn, hoàn tác CSS order). Trang giới hạn tốc độ (trả trang trống khi tải nhanh) → tự chờ, thử lại và tải chậm lại một lúc. Trang có tên chương trong link (…/chuong-2-ten-chuong, như apptruyenchu.app): tự đi theo nút “Chương sau” (bắt đầu từ chương đang mở). Trang chặn tải tự động hoặc chỉ gửi một phần chương (như xtruyen.vn) không được hỗ trợ. Hai mã: mã ngắn (tự cập nhật, tải `grabber.js` từ trang app) và mã đầy đủ (dự phòng khi trang chặn script ngoài).

**Nhập từ link**: dán link chương (mẫu …/chuong-N), xem trước tên truyện + nội dung, chọn “từ chương … đến …”, tải tuần tự (4 chương/lượt), tự dừng ở chương cuối, đọc được ngay khi lô đầu xong, “Tải thêm chương mới”/“Tải tiếp” khi lỗi mạng. Trích nội dung tự động (khung nội dung phổ biến hoặc đoạn văn dài nhất), bỏ chữ giao diện (Mục lục, Chương trước/sau…).

**Nhập thêm chương** (Chi tiết sách): chọn một tệp khác (DOCX, TXT, EPUB, PDF có chữ, .novel.json) để thêm chương vào truyện đang có, ví dụ tệp chương 51–100 sau tệp 1–50. Xem trước: số chương mới / đã có / đang có, chương còn thiếu; chương đã có thì giữ bản cũ hoặc thay bằng bản mới (giữ vị trí đọc). Khi mọi chương có số, chương mới được xếp theo số chương (chương thiếu nằm đúng chỗ); nếu không thì thêm sau chương cuối. Vị trí đọc, dấu trang, chương cũ giữ nguyên.

**Thuần Việt** (nút chữ ⇄ trên thanh trên của trình đọc): chuyển convert sang tiếng Việt tự nhiên trên máy, miễn phí, không cần mạng — xem [DICTIONARY.md](DICTIONARY.md). Từ điển có sẵn ~790 mục (ngữ pháp convert, Vietphrase, Hán Việt → lời thường, cụm từ, ~140 thành ngữ, mục theo ngữ cảnh như “khủng bố” → “đáng sợ” trừ “phần tử khủng bố”); khớp cụm dài nhất, nguyên âm tiết, không vượt dấu câu; thứ tự: của bạn > gói nhập > có sẵn; ký hiệu `*` (một từ) và `{số}`; 4 kiểu chuyển; thể loại truyện; mẫu câu (“hắn đích kiếm” → “thanh kiếm của hắn”, lượng từ, “X đạo:”, thán từ). Bảng: bật/tắt, kiểu, thể loại, chuyển sẵn chương này / cả truyện / khoảng chương (chạy từng phần, lưu lại, chỉ chuyển lại chương có chứa cụm vừa đổi). **Sửa từ khi đọc**: chọn chữ → “Sửa từ” → hiện cụm gốc convert và nghĩa đang dùng → lưu (truyện này / mọi truyện), đọc lại chương ngay hoặc không. **Màn hình Từ điển**: tìm có/không dấu theo gốc hoặc nghĩa, lọc (Hán Việt, Vietphrase, Thuần Việt, Của tôi, Tên & thuật ngữ, Theo ngữ cảnh), thêm/sửa/xoá, tắt mục, nghĩa phụ và nghĩa ưu tiên, loại, thẻ, độ ưu tiên, quy tắc ngữ cảnh, nguồn của mục; nhập nhiều tệp JSON/CSV/TSV/TXT có xem trước (mới / trùng / khác nghĩa / lỗi, chọn cách xử lý xung đột), lưu thành gói riêng; xuất của tôi/toàn bộ/từng gói; sao lưu và khôi phục. Danh sách từ điển cũ được tự chuyển sang. Bảng tên của truyện vẫn được gửi cho Gemini khi dịch mượt.

**Dịch mượt bằng Gemini** (trong bảng Thuần Việt): khoá Gemini miễn phí (Google AI Studio) lưu trên máy; chọn model: **Gemma** (mặc định — nhiều lượt miễn phí nhất; chậm hơn vì tự suy nghĩ trước khi viết, ~1–3 phút/chương, 1 chương/lượt), Flash (câu hay nhất, ít lượt), Flash-Lite; app tự chọn bản mới nhất khoá dùng được; dịch chương này / 5 / 20 chương tiếp — **mỗi lượt gộp 2–3 chương** (≤ 24.000 chữ), chương trả về thiếu đoạn được dịch lại riêng; bỏ qua chương đã dịch, dừng giữa chừng; mỗi chương ≈ 1 lượt; hiện tiến độ trực tiếp (đang suy nghĩ / đang viết … ký tự / đang chờ giới hạn phút), tự dừng nếu đứng quá 2,5 phút; máy chủ quá tải (503) → chờ và thử lại, rồi tự đổi model (Gemma bản khác → Flash-Lite); bản dịch lưu trên máy, đọc offline; bật/tắt hiển thị; xoá bản dịch từng chương; báo rõ khi hết lượt trong ngày, khoá sai, hoặc bị bộ lọc nội dung chặn.

**Dịch bằng Claude** (trang “Dịch truyện”, chạy trong app Claude, dùng lượt của gói Claude của người dùng — không cần khoá API): mở tệp .novel.json → dịch 10 / 20 / 50 chương tiếp bằng Claude Haiku (cùng lời dặn như Gemini, giữ ta/ngươi, bảng tên riêng), mỗi chương một yêu cầu, xem chữ hiện ra trực tiếp, giữ màn hình sáng, lưu tiến độ để chạy tiếp; hết lượt Claude thì dừng và báo; nút “Tải bản dịch” tạo tệp `…-da-dich.novel.json` (gói truyện bình thường + `translated` cho mỗi chương đã dịch). Nhập tệp này vào app: chương gốc được nhập/nối như mọi gói, bản dịch lưu làm bản dịch mượt ✦ của chương cùng số. Chỉ chạy khi trang đang mở (iOS không chạy trang ngầm).

**Bản web (GitHub Pages)**: cùng mã nguồn, chạy trong Safari/Chrome, thêm vào màn hình chính như app (manifest + service worker để mở offline), dữ liệu lưu IndexedDB.

## Chưa hoàn thiện / giới hạn

| Hạng mục | Tình trạng |
| --- | --- |
| Proxy công cộng | Không ổn định (đã xác nhận khi dùng thật) — giữ lại làm cách phụ; nên dùng dấu trang “Lấy truyện”. |
| Dấu trang “Lấy truyện” | Đã test trên trang giả lập trong Chrome, chưa test trên Safari thật với metruyenchu.co (môi trường build không truy cập được trang). Nếu trang bật chống bot mạnh hoặc chương cần đăng nhập/VIP thì có thể không lấy được. Trên Safari, nút “Lưu vào Tệp” dùng bảng Chia sẻ của iOS. |
| Trích nội dung web | Dựa trên heuristic chung, chưa kiểm tra trên HTML thật của metruyenchu.co; chương VIP / cần đăng nhập / chữ hiển thị bằng mã thì không lấy được (báo lỗi rõ). |
| Dịch mượt (Gemini) | Cần mạng; giới hạn lượt miễn phí mỗi ngày do Google đặt và hay thay đổi; ở gói miễn phí Google có thể dùng dữ liệu gửi lên để cải thiện sản phẩm; chưa thử với khoá thật (đã test bằng API giả lập). Đoạn đánh dấu không hiện trên bản dịch mượt. |
| Thuần Việt | Dựa trên từ điển + điều kiện ngữ cảnh ghi sẵn, không hiểu nghĩa câu: không sắp lại câu dài, xưng hô (ta/ngươi/hắn) giữ nguyên; bộ có sẵn ~790 mục tự biên soạn (không có bộ Vietphrase nào có giấy phép rõ để đóng gói) — phần còn lại bổ sung bằng nhập tệp hoặc “Sửa từ”. Đoạn đánh dấu lưu theo vị trí ký tự nên có thể lệch vài chữ khi bật/tắt. |
| Bản web trên Safari | Dữ liệu nằm trong trình duyệt: xoá dữ liệu Safari là mất thư viện; nên thêm vào màn hình chính. Đã test trên Chrome (Blink), chưa test trên Safari thật. |
| Chạy thử trên thiết bị thật | Chưa thực hiện trong môi trường build (không có Xcode/Android SDK). Code đã typecheck, lint, bundle Hermes cho iOS + Android và chạy toàn bộ test engine. |
| OCR offline hoàn toàn | Lần đầu cần Internet để tải tesseract.js + dữ liệu `vie`/`eng` (~10–20 MB) từ jsDelivr; sau đó dùng bộ đệm của WebView. Chưa đóng gói sẵn mô hình vào app. |
| OCR thật end-to-end | Chưa chạy được trong môi trường test (không có canvas/WebView); cần thử trên máy. |
| Bảng mã TCVN3/VNI | Chỉ phát hiện và cảnh báo, chưa chuyển đổi sang Unicode. |
| PDF có mật khẩu | Báo lỗi rõ ràng, chưa hỗ trợ nhập mật khẩu. |
| Đồng bộ đám mây (Supabase/PostgreSQL) | Không triển khai (ứng dụng cá nhân, offline). Schema sẵn sàng mở rộng. |
| Tablet | Chạy được, bố cục co giãn; chưa có chế độ hai trang song song. |
| Phông chữ | Dùng phông hệ thống; chưa nhúng phông tuỳ chọn (Literata, Bookerly…). |
| Hình ảnh trong EPUB/PDF | Chỉ hiển thị văn bản (giữ alt text). |
| CMap CJK hiếm | Đã nhúng các CMap phổ biến (GB/CNS/JIS/KS UCS2/UTF16…); PDF dùng CMap khác có thể mất chữ ở font đó → trang được đánh dấu để OCR. |
| Mở trình đọc từ màn Dấu trang khi đang đọc | Mở thêm một màn đọc mới trên ngăn xếp (vẫn đúng vị trí, nút Quay lại về màn trước). |
