/**
 * In-reader panel: "Thuần Việt" switch, conversion style, the book's genres, converting chapters
 * ahead of time, and the way into the dictionary. Works fully offline.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { GENRES, STYLES, type ConvertStyle } from '../core/dict/types';
import { convertRange, dictStats, engineFor, getBookDictInfo, setBookGenres, useDictVersion } from '../services/dictionary';
import { Button, ProgressBar } from '../ui/components';
import { GeminiSection } from './GeminiSection';
import { radius, space } from '../ui/theme';
import type { ReaderTheme } from './settings';

const SAMPLE = 'Nữ nhân kia nhìn thoáng qua hắn, kỳ thật trong lòng có chút khẩn trương. Thực lực của hắn đã đạt đến một cảnh giới cực kỳ khủng bố.';

export function ThuanVietPanel({
  bookId,
  enabled,
  onToggle,
  style,
  onStyle,
  chapterIdx,
  chapterCount,
  onOpenDictionary,
  theme,
  gemini,
}: {
  bookId: string;
  enabled: boolean;
  onToggle: (v: boolean) => void;
  style: ConvertStyle;
  onStyle: (v: ConvertStyle) => void;
  chapterIdx: number;
  chapterCount: number;
  onOpenDictionary: () => void;
  theme: ReaderTheme;
  gemini: Omit<React.ComponentProps<typeof GeminiSection>, 'bookId' | 'theme'> | null;
}) {
  const version = useDictVersion((s) => s.version);
  const [preview, setPreview] = useState('');
  const [genres, setGenres] = useState<string[] | null>(null);
  const [stats, setStats] = useState<{ total: number; user: number; enabled: number } | null>(null);
  const [range, setRange] = useState({ from: String(chapterIdx + 1), to: String(Math.min(chapterCount, chapterIdx + 20)) });
  const [job, setJob] = useState<{ done: number; total: number; result?: string } | null>(null);
  const cancel = useRef({ aborted: false });

  useEffect(() => {
    let alive = true;
    getBookDictInfo(bookId).then((i) => alive && setGenres(i.genres));
    dictStats().then((s) => alive && setStats(s));
    return () => {
      alive = false;
    };
  }, [bookId, version]);

  useEffect(() => {
    let alive = true;
    engineFor(bookId, style).then((e) => alive && setPreview(e(SAMPLE)));
    return () => {
      alive = false;
    };
  }, [bookId, style, version]);

  const surface = theme.id === 'dark' || theme.id === 'amoled' ? '#2B2C30' : 'rgba(0,0,0,0.06)';
  const muted = { color: theme.muted, fontSize: 13, lineHeight: 18 };
  const label = [muted, { fontWeight: '700' as const, letterSpacing: 0.6 }];
  const text = { color: theme.chromeText };

  const runRange = async (from: number, to: number) => {
    const a = Math.max(0, Math.min(from, to));
    const b = Math.min(chapterCount - 1, Math.max(from, to));
    if (b < a) return;
    cancel.current = { aborted: false };
    setJob({ done: 0, total: b - a + 1 });
    try {
      const r = await convertRange(bookId, a, b, style, (done, total) => setJob({ done, total }), cancel.current);
      setJob({ done: b - a + 1, total: b - a + 1, result: cancel.current.aborted ? 'Đã dừng.' : `Xong: ${r.converted} chương chuyển mới, ${r.reused} chương đã có sẵn.` });
    } catch (e) {
      setJob((j) => j && { ...j, result: e instanceof Error ? e.message : 'Lỗi khi chuyển' });
    }
  };
  const running = job && !job.result;

  const toggleGenre = (id: string) => {
    if (!genres) return;
    const next = genres.includes(id) ? genres.filter((g) => g !== id) : [...genres, id];
    setGenres(next);
    void setBookGenres(bookId, next);
  };

  return (
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <View style={styles.toggle}>
        <View style={{ flex: 1, paddingRight: space.md }}>
          <Text style={[text, { fontSize: 16, fontWeight: '600' }]}>Đọc bản thuần Việt</Text>
          <Text style={muted}>Chuyển chữ convert sang tiếng Việt tự nhiên bằng từ điển trên máy — miễn phí, không cần mạng. Bản gốc giữ nguyên.</Text>
        </View>
        <Switch value={enabled} onValueChange={onToggle} trackColor={{ true: theme.accent }} />
      </View>

      <View style={[styles.sample, { backgroundColor: surface }]}>
        <Text style={muted}>{SAMPLE}</Text>
        <Text style={[text, { fontSize: 14, lineHeight: 20 }]}>→ {preview}</Text>
      </View>

      <Text style={label}>CÁCH CHUYỂN</Text>
      <View style={[styles.group, { backgroundColor: surface }]}>
        {STYLES.map((s, i) => (
          <Pressable
            key={s.id}
            onPress={() => onStyle(s.id)}
            accessibilityRole="radio"
            accessibilityState={{ selected: style === s.id }}
            style={[styles.option, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[text, { fontSize: 15, fontWeight: style === s.id ? '700' : '400' }]}>{s.label}</Text>
              <Text style={muted}>{s.hint}</Text>
            </View>
            {style === s.id ? <Ionicons name="checkmark" size={20} color={theme.accent} /> : null}
          </Pressable>
        ))}
      </View>

      <Text style={label}>THỂ LOẠI TRUYỆN NÀY</Text>
      <Text style={muted}>Một số từ chỉ đổi theo thể loại (ví dụ “tửu điếm” → “khách sạn” với truyện đô thị). Kiểu “Linh hoạt” dựa vào đây.</Text>
      <View style={styles.chips}>
        {GENRES.map((g) => {
          const on = genres?.includes(g.id);
          return (
            <Pressable
              key={g.id}
              onPress={() => toggleGenre(g.id)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: !!on }}
              style={[styles.chip, { borderColor: on ? theme.accent : theme.border, backgroundColor: on ? theme.accent : 'transparent' }]}>
              <Text style={{ color: on ? '#fff' : theme.chromeText, fontSize: 14 }}>{g.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={label}>CHUYỂN SẴN</Text>
      <Text style={muted}>Chương được chuyển khi mở và lưu lại; chỉ chuyển lại khi từ điển đổi đúng từ có trong chương. Chuyển sẵn để lật trang không phải chờ.</Text>
      <View style={styles.row}>
        <Button compact kind="secondary" title="Chương này" disabled={!!running} onPress={() => runRange(chapterIdx, chapterIdx)} />
        <Button compact kind="secondary" title="Cả truyện" disabled={!!running || !chapterCount} onPress={() => runRange(0, chapterCount - 1)} />
      </View>
      <View style={styles.row}>
        <Text style={[text, { fontSize: 15 }]}>Từ chương</Text>
        <TextInput value={range.from} onChangeText={(v) => setRange((r) => ({ ...r, from: v.replace(/\D/g, '') }))} keyboardType="number-pad" style={[styles.num, { backgroundColor: surface, color: theme.chromeText }]} accessibilityLabel="Từ chương" />
        <Text style={[text, { fontSize: 15 }]}>đến</Text>
        <TextInput value={range.to} onChangeText={(v) => setRange((r) => ({ ...r, to: v.replace(/\D/g, '') }))} keyboardType="number-pad" style={[styles.num, { backgroundColor: surface, color: theme.chromeText }]} accessibilityLabel="Đến chương" />
        <Button compact kind="secondary" title="Chuyển" disabled={!!running} onPress={() => runRange((parseInt(range.from, 10) || 1) - 1, (parseInt(range.to, 10) || 1) - 1)} />
      </View>
      {job ? (
        <View style={{ gap: 6 }}>
          <ProgressBar value={job.total ? job.done / job.total : 0} color={theme.accent} />
          <View style={styles.row}>
            <Text style={[muted, { flex: 1 }]}>{job.result ?? `Đang chuyển ${job.done}/${job.total} chương…`}</Text>
            {running ? <Button compact kind="ghost" title="Dừng" onPress={() => (cancel.current.aborted = true)} /> : null}
          </View>
        </View>
      ) : null}

      <Text style={label}>TỪ ĐIỂN</Text>
      <View style={[styles.dict, { backgroundColor: surface }]}>
        <Ionicons name="book-outline" size={20} color={theme.accent} />
        <View style={{ flex: 1 }}>
          <Text style={[text, { fontSize: 15 }]}>{stats ? `${stats.enabled.toLocaleString('vi-VN')} mục đang dùng · ${stats.user.toLocaleString('vi-VN')} của bạn` : 'Đang tải…'}</Text>
          <Text style={muted}>Dùng được khi không có mạng. Mẹo: khi đọc, chọn chữ → “Sửa từ”.</Text>
        </View>
      </View>
      <Button compact title="Mở từ điển" icon="search" onPress={onOpenDictionary} />

      {gemini ? <GeminiSection bookId={bookId} theme={theme} {...gemini} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.md },
  toggle: { flexDirection: 'row', alignItems: 'center' },
  sample: { borderRadius: radius.md, padding: space.md, gap: 6 },
  group: { borderRadius: radius.md, overflow: 'hidden' },
  option: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md, paddingVertical: 10, gap: space.sm, minHeight: 44 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, minHeight: 36, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  num: { borderRadius: radius.sm, paddingHorizontal: 10, paddingVertical: 8, fontSize: 16, minWidth: 64, textAlign: 'center' },
  dict: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderRadius: radius.md, padding: space.md },
});
