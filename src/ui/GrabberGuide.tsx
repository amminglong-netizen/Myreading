/** Guide + copy buttons for the Safari "Lấy truyện" bookmarklet (web version of the app). */
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { fullBookmarklet, shortBookmarklet } from '../core/web/bookmarklet';
import { copyText } from './clipboard';
import { Button, Card, Txt } from './components';
import { radius, space, useAppColors } from './theme';

const FALLBACK_SCRIPT = 'https://amminglong-netizen.github.io/Myreading/web/grabber.js';

export function grabberScriptUrl(): string {
  if (typeof window === 'undefined' || !window.location) return FALLBACK_SCRIPT;
  const m = /^(.*?\/web)(?:\/|$)/.exec(window.location.pathname);
  return m ? `${window.location.origin}${m[1]}/grabber.js` : FALLBACK_SCRIPT;
}

const STEPS_SETUP = [
  'Bấm “Sao chép mã dấu trang” bên dưới.',
  'Trong Safari: mở trang bất kỳ → nút Chia sẻ → Thêm dấu trang → Lưu.',
  'Mở Dấu trang (biểu tượng quyển sách) → Sửa → chạm dấu trang vừa thêm → đổi tên thành “Lấy truyện” → xoá hết ô địa chỉ, dán mã vào → Xong.',
];
const STEPS_USE = [
  'Mở chương truyện trên Safari (ví dụ metruyenchu.co/…/chuong-402).',
  'Mở danh sách Dấu trang của Safari (biểu tượng quyển sách, hoặc nút ••• → Dấu trang) rồi chạm “Lấy truyện”. Đừng gõ tên vào thanh địa chỉ: Safari sẽ báo “Không thể chạy tập lệnh”.',
  'Chọn khoảng chương → Bắt đầu tải → “Lưu vào Tệp”.',
  'Quay lại Novel Reader → Nhập ebook → Chọn tệp → chọn tệp .novel.json. Truyện đã có thì chương mới được nối tiếp vào.',
];

export function GrabberGuide() {
  const c = useAppColors();
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (kind: 'short' | 'full') => {
    const code = kind === 'short' ? shortBookmarklet(grabberScriptUrl()) : fullBookmarklet();
    copyText(code)
      .then(() => setCopied(kind))
      .catch(() => setCopied('error'));
  };
  return (
    <Card style={{ gap: space.md, marginBottom: space.sm }}>
      <Txt variant="title">Lấy truyện bằng Safari</Txt>
      <Txt variant="callout" color={c.textSecondary}>
        Cách chắc chắn nhất trên iPhone: một dấu trang trong Safari tải chương ngay trên trang truyện (không qua proxy), rồi lưu thành tệp để nhập vào app.
      </Txt>
      <Txt variant="label">Cài một lần</Txt>
      <Steps items={STEPS_SETUP} start={1} accent={c.accent} soft={c.accentSoft} />
      <Button title={copied === 'short' ? 'Đã sao chép mã ✓' : 'Sao chép mã dấu trang'} icon="copy-outline" onPress={() => copy('short')} />
      <Txt variant="label">Mỗi lần lấy truyện</Txt>
      <Steps items={STEPS_USE} start={4} accent={c.accent} soft={c.accentSoft} />
      <View style={[styles.note, { backgroundColor: c.surfaceAlt }]}>
        <Txt variant="caption">
          Báo “Không thể chạy tập lệnh”: bạn đã mở dấu trang từ thanh địa chỉ — hãy mở từ danh sách Dấu trang. Nếu vẫn báo, kiểm tra Cài đặt → Safari → Nâng cao → JavaScript đang bật.{'\n\n'}Nếu bấm dấu trang mà báo “Không tải được công cụ”, trang truyện đang chặn tải thêm mã. Khi đó dùng mã đầy đủ (dài hơn) thay cho mã ở bước 3.
        </Txt>
        <Button compact kind="ghost" title={copied === 'full' ? 'Đã sao chép mã đầy đủ ✓' : 'Sao chép mã đầy đủ (dự phòng)'} onPress={() => copy('full')} />
      </View>
      {copied === 'error' ? (
        <Txt variant="caption" color={c.danger}>
          Trình duyệt chặn sao chép. Hãy thử bấm lại.
        </Txt>
      ) : null}
    </Card>
  );
}

function Steps({ items, start, accent, soft }: { items: string[]; start: number; accent: string; soft: string }) {
  return (
    <View style={{ gap: 8 }}>
      {items.map((t, i) => (
        <View key={i} style={styles.step}>
          <View style={[styles.num, { backgroundColor: soft }]}>
            <Txt variant="caption" color={accent} style={{ fontWeight: '700' }}>
              {start + i}
            </Txt>
          </View>
          <Txt variant="callout" style={{ flex: 1 }}>
            {t}
          </Txt>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  step: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  num: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  note: { borderRadius: radius.md, padding: space.md, gap: 4 },
});
