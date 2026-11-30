# Database schema (SQLite)

File: `novel-reader.db` (thư mục SQLite của app). `PRAGMA journal_mode = WAL`, `foreign_keys = ON`,
`busy_timeout = 5000`. Phiên bản schema lưu ở `PRAGMA user_version`; migration nằm trong `src/storage/db.ts`.

```mermaid
erDiagram
  books ||--o{ chapters : has
  books ||--o{ raw_pages : caches
  books ||--o| progress : "reading position"
  books ||--o{ bookmarks : has
  chapters ||--o{ bookmarks : "chapter_id"
```

## books
| Cột | Kiểu | Ghi chú |
| --- | --- | --- |
| id | TEXT PK | |
| title, author | TEXT | người dùng sửa được |
| format | TEXT | `pdf` \| `epub` \| `txt` \| `docx` |
| file_name | TEXT | tên tệp gốc |
| file_path | TEXT | tương đối với thư mục documents (`books/<id>.<ext>`) |
| file_size | INTEGER | byte |
| file_hash | TEXT | MD5 – phát hiện nhập trùng (index `books_hash`) |
| page_count | INTEGER | số trang PDF |
| cover_path | TEXT | `covers/<id>.jpg` |
| status | TEXT | `queued` · `extracting` · `needs_ocr` · `ocr` · `ocr_review` · `detecting` · `ready` · `error` |
| status_detail, error | TEXT | tiến trình / nguyên nhân lỗi |
| warnings | TEXT (JSON) | `[{code, message}]` từ bước nhận diện |
| outline | TEXT (JSON) | bookmark PDF đã giải (title, page, depth) |
| chapter_count, total_chars | INTEGER | tổng hợp, cập nhật khi ghi chương |
| favorite, finished | INTEGER 0/1 | |
| parser_version | INTEGER | để phân tích lại khi engine nâng cấp |
| created_at, updated_at, last_read_at | INTEGER | epoch ms |

## chapters
| Cột | Kiểu | Ghi chú |
| --- | --- | --- |
| id | TEXT PK | giữ nguyên khi đổi tên/gộp; bookmark tham chiếu id này |
| book_id | TEXT FK → books ON DELETE CASCADE | |
| idx | INTEGER | thứ tự 0..n-1 (index `chapters_book_idx(book_id, idx)`) |
| number | INTEGER NULL | số chương parse được |
| title, name, volume | TEXT | `Chương 1: Tiên Lộ`, `Tiên Lộ`, `Quyển 1` |
| content | TEXT | các đoạn nối bằng `\n` (đoạn không chứa xuống dòng) |
| paragraph_count, char_count | INTEGER | |
| char_start | INTEGER | tổng ký tự trước chương → tính % toàn sách |
| start_page | INTEGER | trang PDF bắt đầu |
| origin | TEXT | `heading` · `outline` · `numeric` · `auto-split` · `front-matter` · `single` · `manual` |
| read_at | INTEGER NULL | trạng thái đã đọc |

## raw_pages
Bộ đệm kết quả trích xuất từng trang (dùng để tiếp tục khi bị gián đoạn, OCR, nhận diện lại chương mà không đọc lại PDF).

| Cột | Kiểu | Ghi chú |
| --- | --- | --- |
| book_id, page | PK | |
| source | TEXT | `text` · `ocr` · `none` (không có lớp chữ) |
| confidence | REAL | độ tin cậy OCR |
| lines | TEXT (JSON) | `[{text, x, xEnd, y, fontSize, column, blockLeft, blockRight}]` |

## progress
| Cột | Ghi chú |
| --- | --- |
| book_id PK | |
| chapter_id, chapter_idx | chương đang đọc |
| paragraph, char_offset | vị trí chính xác trong chương (−1 = tiêu đề) — độc lập với chế độ đọc |
| page, page_count | trang hiện tại (chế độ lật trang) |
| scroll_y | offset cuộn (chế độ cuộn) |
| chapter_progress, percent | 0..1 |
| mode | chế độ lúc lưu |
| updated_at | |

## bookmarks
| Cột | Ghi chú |
| --- | --- |
| id PK, book_id FK | |
| kind | `bookmark` (dấu trang) · `highlight` (đánh dấu đoạn) |
| chapter_id, chapter_idx, paragraph, char_offset, end_offset | vị trí; `end_offset` cho highlight |
| excerpt | trích đoạn (dùng để định vị lại sau khi nhận diện lại chương) |
| note | ghi chú |
| percent, created_at | |

## settings
`key TEXT PK, value TEXT (JSON)` — `reader` (cài đặt đọc), `library` (sắp xếp/lọc).

## Mở rộng đồng bộ đám mây (tuỳ chọn)
Các bảng dùng khoá TEXT ngẫu nhiên và `updated_at`, nên có thể ánh xạ 1-1 sang PostgreSQL/Supabase
(thêm `user_id`, đồng bộ `progress`/`bookmarks`/`settings` theo last-write-wins). Chưa triển khai.
