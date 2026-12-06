/** In-reader panel: "Thuần Việt" switch and the reader's replacement lists (free, offline). */
import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { BUILTIN_DICT, buildConverter, parseDict } from '../core/text/thuanViet';
import { getBookDict, getGlobalDict, setBookDict, setGlobalDict } from '../services/thuanViet';
import { Button } from '../ui/components';
import { GeminiSection } from './GeminiSection';
import { radius, space } from '../ui/theme';
import type { ReaderTheme } from './settings';

const SAMPLE = 'Nữ nhân kia nhìn thoáng qua hắn, kỳ thật trong lòng có chút khẩn trương.';

export function ThuanVietPanel({
  bookId,
  enabled,
  onToggle,
  theme,
  gemini,
}: {
  bookId: string;
  enabled: boolean;
  onToggle: (v: boolean) => void;
  theme: ReaderTheme;
  gemini: Omit<React.ComponentProps<typeof GeminiSection>, 'bookId' | 'theme'> | null;
}) {
  const [book, setBook] = useState<string | null>(null);
  const [global, setGlobal] = useState<string | null>(null);
  const [saved, setSaved] = useState({ book: true, global: true });
  const [showBuiltin, setShowBuiltin] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([getBookDict(bookId), getGlobalDict()]).then(([b, g]) => {
      if (!alive) return;
      setBook(b);
      setGlobal(g);
    });
    return () => {
      alive = false;
    };
  }, [bookId]);

  const preview = useMemo(() => buildConverter(BUILTIN_DICT, parseDict(global ?? ''), parseDict(book ?? ''))(SAMPLE), [book, global]);

  const surface = theme.id === 'dark' || theme.id === 'amoled' ? '#2B2C30' : 'rgba(0,0,0,0.06)';
  const input = [styles.input, { backgroundColor: surface, color: theme.chromeText }];
  const muted = { color: theme.muted, fontSize: 13, lineHeight: 18 };
  const label = [muted, { fontWeight: '700' as const, letterSpacing: 0.6 }];

  if (book === null || global === null) return null;

  return (
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <View style={styles.toggle}>
        <View style={{ flex: 1, paddingRight: space.md }}>
          <Text style={{ color: theme.chromeText, fontSize: 16, fontWeight: '600' }}>Đọc bản thuần Việt</Text>
          <Text style={muted}>Thay từ convert bằng tiếng Việt tự nhiên ngay trên máy — miễn phí, không cần mạng. Bản gốc giữ nguyên; sao chép sẽ lấy chữ đang hiển thị.</Text>
        </View>
        <Switch value={enabled} onValueChange={onToggle} trackColor={{ true: theme.accent }} />
      </View>

      <View style={[styles.sample, { backgroundColor: surface }]}>
        <Text style={muted}>{SAMPLE}</Text>
        <Text style={{ color: theme.chromeText, fontSize: 14, lineHeight: 20 }}>→ {preview}</Text>
      </View>

      {gemini ? <GeminiSection bookId={bookId} theme={theme} {...gemini} /> : null}

      <Text style={label}>TỪ ĐIỂN RIÊNG CỦA TRUYỆN NÀY</Text>
      <Text style={muted}>Mỗi dòng: “từ trong convert = từ muốn đọc”. Dùng cho tên riêng, xưng hô… Để trống bên phải để tắt một từ có sẵn (ví dụ “lão bà =”). Gemini cũng dùng bảng này khi dịch mượt.</Text>
      <TextInput
        value={book}
        onChangeText={(t) => {
          setBook(t);
          setSaved((s) => ({ ...s, book: false }));
        }}
        multiline
        placeholder={'Lâm Phàm = Lâm Phạm\nsư tôn = sư phụ'}
        placeholderTextColor={theme.muted}
        autoCapitalize="none"
        style={[input, { minHeight: 96, textAlignVertical: 'top' }]}
      />
      {!saved.book ? (
        <Button compact title="Lưu từ điển truyện" onPress={() => setBookDict(bookId, book).then(() => setSaved((s) => ({ ...s, book: true })))} />
      ) : null}

      <Text style={label}>TỪ ĐIỂN CHUNG (MỌI TRUYỆN)</Text>
      <TextInput
        value={global}
        onChangeText={(t) => {
          setGlobal(t);
          setSaved((s) => ({ ...s, global: false }));
        }}
        multiline
        placeholder={'linh thạch = đá linh khí\nthủ hạ = cấp dưới'}
        placeholderTextColor={theme.muted}
        autoCapitalize="none"
        style={[input, { minHeight: 96, textAlignVertical: 'top' }]}
      />
      {!saved.global ? (
        <Button compact title="Lưu từ điển chung" onPress={() => setGlobalDict(global).then(() => setSaved((s) => ({ ...s, global: true })))} />
      ) : null}

      <Button compact kind="ghost" title={showBuiltin ? 'Ẩn từ điển có sẵn' : `Xem từ điển có sẵn (${BUILTIN_DICT.length} cụm từ)`} onPress={() => setShowBuiltin((v) => !v)} />
      {showBuiltin ? (
        <Text selectable style={[muted, { fontSize: 13, lineHeight: 21 }]}>
          {BUILTIN_DICT.filter(([a, b]) => a !== b)
            .map(([a, b]) => `${a} → ${b}`)
            .join('\n')}
        </Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.md },
  input: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 11, fontSize: 15 },
  toggle: { flexDirection: 'row', alignItems: 'center' },
  sample: { borderRadius: radius.md, padding: space.md, gap: 6 },
});
