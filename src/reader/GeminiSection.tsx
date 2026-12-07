/** "Dịch mượt bằng Gemini" part of the Thuần Việt panel (the reader's own free Gemini key). */
import React, { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import {
  cancelSmooth,
  getGeminiSettings,
  removeSmooth,
  setGeminiSettings,
  smoothRange,
  useSmoothJob,
  familyOf,
  type GeminiSettings,
  type ModelFamily,
} from '../services/gemini';

const FAMILIES: { id: ModelFamily; label: string; hint: string }[] = [
  { id: 'gemma', label: 'Gemma', hint: 'Model mở của Google: nhiều lượt miễn phí nhất mỗi ngày. Chậm hơn (tự suy nghĩ trước khi viết, khoảng 1–3 phút mỗi chương); câu văn có thể kém Flash một chút.' },
  { id: 'flash', label: 'Flash', hint: 'Câu văn hay nhất, nhưng gói miễn phí chỉ có ít lượt mỗi ngày.' },
  { id: 'lite', label: 'Flash-Lite', hint: 'Nhẹ hơn Flash, nhiều lượt hơn Flash; ít lượt hơn Gemma.' },
];
import { Button, ProgressBar } from '../ui/components';
import { radius, space } from '../ui/theme';
import type { ReaderTheme } from './settings';

export function GeminiSection({
  bookId,
  chapterId,
  chapterIdx,
  chapterTitle,
  isSmooth,
  showSmooth,
  onToggleShow,
  onDone,
  theme,
}: {
  bookId: string;
  chapterId: string;
  chapterIdx: number;
  chapterTitle: string;
  isSmooth: boolean;
  showSmooth: boolean;
  onToggleShow: (v: boolean) => void;
  /** After a run finishes (to re-render the chapter being read). */
  onDone?: () => void;
  theme: ReaderTheme;
}) {
  const [s, setS] = useState<GeminiSettings | null>(null);
  const [key, setKey] = useState('');
  const job = useSmoothJob();
  const mine = job.running?.bookId === bookId ? job.running : null;

  useEffect(() => {
    let alive = true;
    getGeminiSettings().then((v) => alive && setS(v));
    return () => {
      alive = false;
    };
  }, [job.version]);

  const surface = theme.id === 'dark' || theme.id === 'amoled' ? '#2B2C30' : 'rgba(0,0,0,0.06)';
  const muted = { color: theme.muted, fontSize: 13, lineHeight: 18 };
  const label = [muted, { fontWeight: '700' as const, letterSpacing: 0.6 }];

  const run = (count: number, force = false) => {
    smoothRange(bookId, chapterIdx, count, force)
      .then(() => onDone?.())
      .catch(() => onDone?.());
  };

  if (!s) return null;

  return (
    <View style={{ gap: space.md }}>
      <Text style={label}>DỊCH MƯỢT BẰNG GEMINI (MIỄN PHÍ)</Text>
      {!s.apiKey ? (
        <>
          <Text style={muted}>
            Sắp xếp lại câu convert thành câu văn tự nhiên (đảo trật tự, lượng từ, câu bị động…). Dùng khoá Gemini miễn phí của bạn — cần mạng khi dịch, mỗi ngày có giới hạn lượt; bản dịch được lưu
            trên máy để đọc offline.
          </Text>
          <Pressable onPress={() => Linking.openURL('https://aistudio.google.com/apikey').catch(() => undefined)}>
            <Text style={{ color: theme.accent, fontSize: 14, fontWeight: '600' }}>Lấy khoá miễn phí tại Google AI Studio →</Text>
          </Pressable>
          <TextInput
            value={key}
            onChangeText={setKey}
            placeholder="Dán khoá Gemini (AIza…)"
            placeholderTextColor={theme.muted}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            style={[styles.input, { backgroundColor: surface, color: theme.chromeText }]}
          />
          <Button title="Lưu khoá Gemini" icon="key-outline" disabled={key.trim().length < 20} onPress={() => setGeminiSettings({ apiKey: key.trim() }).then(setS)} />
        </>
      ) : (
        <>
          <View style={[styles.status, { backgroundColor: surface }]}>
            <Text style={{ color: theme.chromeText, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>
              {chapterTitle}
            </Text>
            <Text style={muted}>{isSmooth ? '✦ Đã có bản dịch mượt' : 'Chưa dịch mượt'}</Text>
          </View>
          {mine ? (
            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.chromeText, fontSize: 14 }} numberOfLines={1}>
                Đang dịch {mine.done}/{mine.total} · {mine.current}
              </Text>
              {mine.detail ? (
                <Text style={muted} numberOfLines={2}>
                  {mine.detail}
                  {mine.model ? ` · ${mine.model}` : ''}
                </Text>
              ) : null}
              <ProgressBar value={mine.total ? (mine.done + 0.3) / mine.total : 0.1} track={theme.border} color={theme.accent} />
              <Button compact kind="ghost" title="Dừng sau chương này" onPress={cancelSmooth} />
            </View>
          ) : (
            <View style={{ gap: space.sm }}>
              <Button title={isSmooth ? 'Dịch lại chương này' : 'Dịch mượt chương này'} icon="sparkles-outline" onPress={() => run(1, isSmooth)} disabled={!!job.running} />
              <View style={styles.row}>
                <Button compact kind="secondary" title="5 chương tiếp" style={{ flex: 1 }} onPress={() => run(5)} disabled={!!job.running} />
                <Button compact kind="secondary" title="20 chương tiếp" style={{ flex: 1 }} onPress={() => run(20)} disabled={!!job.running} />
              </View>
              <Text style={muted}>Chương đã dịch sẽ được bỏ qua. Mỗi lượt miễn phí dịch 2–3 chương (tuỳ độ dài). Đã dịch {s.chapters} chương.</Text>
            </View>
          )}
          {job.error && !mine ? <Text style={{ color: '#C0392B', fontSize: 13 }}>{job.error}</Text> : null}
          <View style={styles.toggle}>
            <Text style={{ color: theme.chromeText, fontSize: 15, flex: 1 }}>Hiện bản dịch mượt khi đọc</Text>
            <Switch value={showSmooth} onValueChange={onToggleShow} trackColor={{ true: theme.accent }} />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.chromeText, fontSize: 15 }}>Model</Text>
            <View style={styles.row}>
              {FAMILIES.map((f) => (
                <Button
                  key={f.id}
                  compact
                  kind={familyOf(s) === f.id ? 'primary' : 'secondary'}
                  title={f.label}
                  style={{ flex: 1 }}
                  onPress={() => setGeminiSettings({ family: f.id, lite: undefined, model: '' }).then(setS)}
                />
              ))}
            </View>
            <Text style={muted}>{FAMILIES.find((f) => f.id === familyOf(s))?.hint}</Text>
          </View>
          <View style={styles.row}>
            {isSmooth ? <Button compact kind="ghost" title="Xoá bản dịch chương này" style={{ flex: 1 }} onPress={() => removeSmooth(chapterId).then(() => onDone?.())} /> : null}
            <Button compact kind="ghost" title="Đổi / xoá khoá" style={{ flex: 1 }} onPress={() => setGeminiSettings({ apiKey: '', model: '' }).then(setS)} />
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  input: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 11, fontSize: 15 },
  status: { borderRadius: radius.md, padding: space.md, gap: 4 },
  row: { flexDirection: 'row', gap: space.sm },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
