# Từ điển Thuần Việt (offline)

Chuyển chữ convert (Vietphrase / Hán Việt máy dịch) sang tiếng Việt tự nhiên ngay trên máy: không cần mạng, không gọi API, không AI.

## Kiến trúc

| Phần | Tệp | Việc |
|---|---|---|
| Mô hình dữ liệu | `src/core/dict/types.ts` | `DictEntry`, loại (category), ngữ cảnh, kiểu chuyển, thể loại |
| Mẫu câu có sẵn | `src/core/dict/patterns.ts` | 的 (“hắn đích kiếm” → “kiếm của hắn”), lượng từ, “X đạo:”, thán từ |
| Bộ chuyển | `src/core/dict/engine.ts` | cây tiền tố (trie) theo âm tiết, khớp dài nhất, ngữ cảnh, giữ hoa/thường, chia nhỏ chương |
| Tệp từ điển | `src/core/dict/format.ts` | đọc/ghi JSON, CSV, TSV, TXT; trùng & xung đột khi nhập |
| Bộ nhớ đệm | `src/core/dict/cache.ts` | nhật ký thay đổi (revision) để biết chương đã chuyển còn đúng không |
| Lưu trên máy | `src/services/dictionary.ts` | gói từ điển, sửa/xoá, nhập/xuất, sao lưu, chuyển chương, di chuyển dữ liệu cũ |
| Màn hình | `src/app/dictionary.tsx` | tìm, lọc, thêm/sửa/xoá/tắt, nhập có xem trước, xuất, sao lưu, gói |
| Khi đọc | `src/reader/ThuanVietPanel.tsx`, `src/reader/QuickEditSheet.tsx` | bật/tắt, kiểu chuyển, thể loại truyện, chuyển sẵn, “Sửa từ” |

Lưu trữ dùng `SettingsRepo` (SQLite trên điện thoại, IndexedDB trên web):

- `dict:index` — phiên bản schema, nhật ký thay đổi, danh sách gói, mục có sẵn đã tắt
- `dict:pack:<id>` — mục của “Từ điển của tôi” (`user`) và từng gói đã nhập
- `dict:book:<bookId>` — thể loại của truyện
- `conv:<chapterId>` — chương đã chuyển (revision, kiểu, văn bản)

Gói có sẵn đi kèm app (`data/dictionaries/builtin-vi.json`) và không bao giờ bị ghi; người đọc chỉ tắt hoặc ghi đè.

## Cách chuyển một đoạn

1. **Mẫu câu có sẵn** chạy trên chữ convert.
2. **Từ điển**: tách đoạn thành âm tiết (chữ Hán: từng chữ). Tại mỗi âm tiết, đi theo cây tiền tố xa nhất có thể; cụm **dài nhất** có mục hợp ngữ cảnh thắng, nếu không thì thử cụm ngắn hơn. Một cụm chỉ nối các âm tiết cách nhau bằng dấu cách — không vượt qua dấu câu, không bắt đầu/kết thúc giữa một từ.
3. Giữa các mục cùng cụm: **của tôi > gói nhập (gói nhập sau thắng) > có sẵn**, rồi mục có điều kiện ngữ cảnh khớp, rồi “ưu tiên”, rồi độ ưu tiên số.
4. Dấu câu, khoảng trắng, chữ ngoài cụm khớp giữ nguyên. Hoa/thường giữ theo chữ gốc (“Nữ nhân” → “Phụ nữ”, “NỮ NHÂN” → “PHỤ NỮ”).

Nghĩa để trống = **giữ nguyên** cụm (và chặn các mục ngắn hơn bên trong nó).

### Kiểu chuyển

| Kiểu | Dùng |
|---|---|
| Thuần Việt tự nhiên | tất cả loại |
| Giữ phong cách truyện | bỏ `hanviet`, `idiom` (giữ “phụ thân”, thành ngữ cổ trang) |
| Sát nghĩa | chỉ `grammar`, tên riêng/xưng hô/thuật ngữ, mục riêng của truyện; không đổi thán từ |
| Linh hoạt theo ngữ cảnh | như tự nhiên, nhưng `hanviet`/`idiom` chỉ dùng cho truyện gắn thể loại hiện đại |

Mục của người đọc luôn được dùng (trừ kiểu “Sát nghĩa”: chỉ tên, thuật ngữ, xưng hô, ngữ pháp và mục riêng của truyện).

## Schema (phiên bản 1)

```json
{
  "version": 1,
  "language": "vi-convert→vi",
  "name": "Tên gói",
  "source": "Nguồn",
  "license": "CC0-1.0",
  "dictionary": [
    {
      "source": "khủng bố",
      "target": "đáng sợ",
      "alts": ["kinh khủng"],
      "category": "context",
      "tags": ["đô thị"],
      "priority": 0,
      "context": { "notBefore": ["phần tử", "tổ chức"], "notAfter": ["tấn công"] },
      "enabled": true,
      "preferred": false
    }
  ]
}
```

- `source`: chữ như trong bản convert. `*` = một từ bất kỳ, `{số}` (hoặc `#` trong JSON) = một con số; dùng `$1`, `$2` trong `target`. Ví dụ `một bên * một bên` → `vừa $1 vừa`.
- `category`: `grammar`, `vietphrase`, `hanviet`, `expression`, `idiom`, `term`, `name`, `pronoun`, `context` (tên tiếng Anh như `common`, `names`, `cultivation` được tự đổi).
- `context`: `genres`, `books`, `before`, `after`, `notBefore`, `notAfter`, `sentence`, `notSentence` — mọi điều kiện ghi ra phải đúng. `context` dạng mảng (như `["cultivation","xianxia"]`) được hiểu là thể loại.
- Thể loại: `do-thi`, `tu-tien`, `he-thong`, `tan-the`, `di-nang`, `khoa-huyen`, `lich-su`, `vo-han`, `vong-du`, `ngon-tinh` (tên tiếng Anh/Việt thường gặp được tự đổi). Mục gắn thể loại chỉ dùng cho truyện được gắn thể loại đó.

### TXT

```
# ghi chú
## category: name
Lâm Phàm=Lâm Phạm
## category:
大家=mọi người/đại gia
khủng bố=đáng sợ | notafter=phần tử,tấn công | priority=5
{số} công lý=$1 cây số
```

Một dòng “gốc = nghĩa” (`=`, `→` hoặc `->`), nghĩa phụ cách bằng `/` (kiểu Vietphrase). Thêm trường sau ` | `. `## category:` / `## tags:` đặt mặc định cho các dòng dưới.

### CSV / TSV

Có hàng tiêu đề: `source,target,alts,category,tags,priority,enabled,genres,before,after,notBefore,notAfter,sentence,notSentence` (danh sách cách bằng `;`). Không có tiêu đề: cột 1 = gốc, cột 2 = nghĩa, cột 3 = loại.

## Nhập, xuất, sao lưu

- **Nhập** (một hoặc nhiều tệp): xem trước số mục mới / trùng / khác nghĩa / dòng lỗi. Khác nghĩa: giữ bản cũ, dùng bản nhập, hoặc thêm làm nghĩa phụ. Lưu thành **gói riêng** (bật/tắt, xuất, xoá cả gói) hoặc trộn vào **Từ điển của tôi**.
- **Xuất**: chỉ của tôi hoặc toàn bộ, JSON/CSV/TSV/TXT; xuất từng gói.
- **Sao lưu**: một tệp JSON (`"kind": "myreading-dict-backup"`) gồm các gói, mục có sẵn đã tắt, thể loại truyện. Khôi phục: “Nhập tệp” → chọn tệp sao lưu.
- **Di chuyển dữ liệu cũ**: danh sách “từ điển chung” và “từ điển riêng của truyện” của bản trước được chuyển vào “Từ điển của tôi” (mục riêng truyện giữ giới hạn truyện đó) ở lần mở đầu tiên.

## Khi đọc

- Bật “Đọc bản thuần Việt” trong bảng Thuần Việt. Bản gốc trong máy không bị sửa; tắt là thấy lại ngay.
- Chương được chuyển từng phần nhỏ (không đứng màn hình) và lưu lại. Khi từ điển đổi, chỉ những chương **có chứa** cụm vừa đổi mới bị chuyển lại; nhập gói, bật/tắt gói, khôi phục làm mọi chương chuyển lại.
- “Chuyển sẵn”: chương này, cả truyện, hoặc một khoảng chương.
- **Sửa từ**: chọn chữ trên trang → “Sửa từ”. App tìm lại cụm gốc trong bản convert (ví dụ đang hiện “phụ nữ” → gốc “nữ nhân”), cho sửa nghĩa, chọn loại, chỉ truyện này hay mọi truyện, và đọc lại chương ngay hay không.

## Nguồn dữ liệu và giấy phép

| Bộ | Nguồn | Giấy phép | Phủ |
|---|---|---|---|
| Từ điển có sẵn (`data/dictionaries/builtin-vi.txt` → `.json`) | Biên soạn riêng cho Myreading | **CC0 1.0** | ~790 mục: ngữ pháp convert, từ Vietphrase thường gặp (đô thị, hệ thống, tận thế, game), Hán Việt → lời thường, cụm từ, ~140 thành ngữ, mục theo ngữ cảnh |

Đã tìm các bộ từ điển mở: có từ điển Trung–Việt / Hán Việt (tra chữ Hán → âm Hán Việt) và các tệp Vietphrase/Names cộng đồng, nhưng:

- Bộ Trung–Việt / Hán Việt có nguồn là **chữ Hán**, còn truyện trong app là **chữ convert tiếng Việt** — không khớp được.
- Tệp Vietphrase cộng đồng không ghi rõ giấy phép phân phối lại, nên **không đóng gói** vào app.

Vì vậy app đóng gói bộ tự biên soạn (CC0) và có công cụ nhập để người đọc tự thêm tệp họ có quyền dùng. Mục nguồn chữ Hán vẫn nhập được, nhưng chỉ khớp khi văn bản có chữ Hán.

**Giới hạn**

- Từ điển + mẫu câu không thay được người dịch: không sắp lại câu dài, không hiểu nghĩa ngoài các điều kiện ngữ cảnh đã ghi.
- Không đổi xưng hô (ta, ngươi, hắn, nàng…) theo mặc định.
- Bộ có sẵn ưu tiên cụm chắc nghĩa; từ đa nghĩa chỉ đổi khi có điều kiện ngữ cảnh.

**Cập nhật bộ có sẵn**: sửa `data/dictionaries/builtin-vi.txt`, chạy `node scripts/build-dict.mjs` (dùng chính bộ đọc TXT của app, báo dòng lỗi và mục trùng), chạy test. Mã mục có sẵn tạo từ cụm + ngữ cảnh nên ổn định qua các lần sửa nghĩa (mục đã tắt vẫn tắt).

## Kiểm thử

- `tests/thuanViet.test.ts` — khớp dài nhất, thứ tự ưu tiên lớp, ngữ cảnh, kiểu chuyển, dấu câu, Unicode, chữ Hán, ánh xạ lựa chọn, chương lớn.
- `tests/dictionary.integration.test.ts` — đọc/ghi 4 định dạng, trùng/xung đột, vô hiệu bộ đệm, di chuyển dữ liệu cũ, lưu sau khởi động lại, ghi đè mục có sẵn, nhập/xuất, sao lưu/khôi phục, chuyển khoảng chương.
- `tests/browser/web-app.e2e.mjs` — trên trình duyệt thật: bật/tắt, đổi kiểu, “Sửa từ” khi đọc, màn hình từ điển (tìm có/không dấu, thêm, sửa, tắt, nhập có xem trước, xuất), còn sau khi tải lại, không gọi mạng.
