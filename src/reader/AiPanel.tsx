/** In-reader panel for AI editing of convert text ("Biên tập bằng AI"). */
import React, { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import {
  AI_MODELS,
  cancelPolish,
  estimateCostPerChapter,
  getAiSettings,
  getGlossary,
  polishRange,
  setAiSettings,
  setGlossary,
  useAiJob,
  type AiSettings,
} from '../services/ai';
import { Alert } from '../ui/alert';
import { Button, ProgressBar, Segmented } from '../ui/components';
import { radius, space } from '../ui/theme';
import type { ReaderTheme } from './settings';

export function AiPanel({
  bookId,
  chapterIdx,
  chapterTitle,
  isPolished,
  showPolished,
  onToggleShow,
  onDone,
  theme,
}: {
  bookId: string;
  chapterIdx: number;
  chapterTitle: string;
  isPolished: boolean;
  showPolished: boolean;
  onToggleShow: (v: boolean) => void;
  /** Called after an editing run finishes (to re-render the current chapter). */
  onDone?: () => void;
  theme: ReaderTheme;
}) {
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [key, setKey] = useState('');
  const [glossary, setGlossaryText] = useState('');
  const [glossarySaved, setGlossarySaved] = useState(true);
  const job = useAiJob();
  const mine = job.running?.bookId === bookId ? job.running : null;

  useEffect(() => {
    let alive = true;
    Promise.all([getAiSettings(), getGlossary(bookId)]).then(([s, g]) => {
      if (!alive) return;
      setAi(s);
      setGlossaryText(g);
    });
    return () => {
      alive = false;
    };
  }, [bookId, job.version]);

  const surface = theme.id === 'dark' || theme.id === 'amoled' ? '#2B2C30' : 'rgba(0,0,0,0.06)';
  const input = [styles.input, { backgroundColor: surface, color: theme.chromeText }];
  const seg = { text: theme.muted, surface, active: theme.bg, activeText: theme.chromeText };
  const muted = { color: theme.muted, fontSize: 13, lineHeight: 18 };

  const run = (count: number, force = false) => {
    polishRange(bookId, chapterIdx, count, force)
      .then(() => onDone?.())
      .catch(() => undefined);
  };

  if (!ai) return null;

  if (!ai.apiKey) {
    return (
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text style={{ color: theme.chromeText, fontSize: 15, lineHeight: 22 }}>
          Biên tập bản convert thành câu tiếng Việt tự nhiên bằng Claude. Mỗi chương chỉ biên tập một lần rồi lưu trên máy, đọc offline được.
        </Text>
        <Text style={muted}>
          Cần khoá Claude API của bạn (bắt đầu bằng “sk-ant-”). Tạo tại platform.claude.com → API keys; tài khoản cần nạp tối thiểu 5 USD. Khoá chỉ lưu trên máy này.
        </Text>
        <Pressable onPress={() => Linking.openURL('https://platform.claude.com/settings/keys').catch(() => undefined)}>
          <Text style={{ color: theme.accent, fontSize: 14, fontWeight: '600' }}>Mở trang tạo khoá API →</Text>
        </Pressable>
        <TextInput
          value={key}
          onChangeText={setKey}
          placeholder="sk-ant-…"
          placeholderTextColor={theme.muted}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          style={input}
        />
        <Segmented value={ai.model} onChange={(model) => setAiSettings({ model }).then(setAi)} colors={seg} options={AI_MODELS.map((m) => ({ value: m.id, label: m.label.split(' · ')[0] }))} />
        <Button
          title="Lưu khoá"
          icon="key-outline"
          disabled={!/^sk-ant-/.test(key.trim())}
          onPress={() => setAiSettings({ apiKey: key.trim() }).then(setAi)}
        />
      </ScrollView>
    );
  }

  const model = AI_MODELS.find((m) => m.id === ai.model) ?? AI_MODELS[0];
  const perChapter = estimateCostPerChapter(model.id);

  return (
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <View style={[styles.status, { backgroundColor: surface }]}>
        <Text style={{ color: theme.chromeText, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>
          {chapterTitle}
        </Text>
        <Text style={muted}>{isPolished ? '✦ Đã có bản biên tập' : 'Chưa biên tập'}</Text>
      </View>

      {mine ? (
        <View style={{ gap: 6 }}>
          <Text style={{ color: theme.chromeText, fontSize: 14 }} numberOfLines={1}>
            Đang biên tập {mine.done}/{mine.total} · {mine.current}
          </Text>
          <ProgressBar value={mine.total ? (mine.done + 0.3) / mine.total : 0.1} track={theme.border} color={theme.accent} />
          <Button compact kind="ghost" title="Dừng sau chương này" onPress={cancelPolish} />
        </View>
      ) : (
        <View style={{ gap: space.sm }}>
          <Button title={isPolished ? 'Biên tập lại chương này' : 'Biên tập chương này'} icon="sparkles-outline" onPress={() => run(1, isPolished)} disabled={!!job.running} />
          <View style={styles.row}>
            <Button compact kind="secondary" title="5 chương tiếp" style={{ flex: 1 }} onPress={() => run(5)} disabled={!!job.running} />
            <Button compact kind="secondary" title="20 chương tiếp" style={{ flex: 1 }} onPress={() => run(20)} disabled={!!job.running} />
          </View>
          <Text style={muted}>Các chương đã biên tập sẽ được bỏ qua. Ước tính ~${perChapter.toFixed(4)}/chương với {model.label.split(' · ')[0]} (1.000 chương ≈ ${(perChapter * 1000).toFixed(1)} USD).</Text>
        </View>
      )}
      {job.error && !mine ? <Text style={{ color: '#C0392B', fontSize: 13 }}>{job.error}</Text> : null}

      <View style={styles.toggle}>
        <Text style={{ color: theme.chromeText, fontSize: 15, flex: 1 }}>Hiện bản biên tập khi đọc</Text>
        <Switch value={showPolished} onValueChange={onToggleShow} trackColor={{ true: theme.accent }} />
      </View>

      <Text style={[muted, { fontWeight: '700', letterSpacing: 0.6 }]}>MODEL</Text>
      <Segmented value={ai.model} onChange={(m) => setAiSettings({ model: m }).then(setAi)} colors={seg} options={AI_MODELS.map((m) => ({ value: m.id, label: m.label.split(' · ')[0] }))} />
      <Text style={muted}>{model.label}</Text>

      <Text style={[muted, { fontWeight: '700', letterSpacing: 0.6 }]}>BẢNG TÊN RIÊNG CỦA TRUYỆN NÀY</Text>
      <Text style={muted}>Mỗi dòng một tên: “cách viết trong convert = cách muốn dùng”. Ví dụ: Phương Bình = Phương Bình, Ma vật = Ma Vật.</Text>
      <TextInput
        value={glossary}
        onChangeText={(t) => {
          setGlossaryText(t);
          setGlossarySaved(false);
        }}
        multiline
        placeholder="Diêu Tuấn = Diêu Tuấn"
        placeholderTextColor={theme.muted}
        style={[input, { minHeight: 90, textAlignVertical: 'top' }]}
      />
      {!glossarySaved ? <Button compact kind="secondary" title="Lưu bảng tên" onPress={() => setGlossary(bookId, glossary).then(() => setGlossarySaved(true))} /> : null}

      <Text style={muted}>
        Đã dùng: {(ai.inputTokens + ai.outputTokens).toLocaleString('vi-VN')} token · khoảng ${ai.costUsd.toFixed(4)}
      </Text>
      <Button
        compact
        kind="ghost"
        title="Đổi / xoá khoá API"
        onPress={() =>
          Alert.alert('Xoá khoá API?', 'Bạn sẽ cần nhập lại khoá để biên tập tiếp. Các chương đã biên tập vẫn được giữ.', [
            { text: 'Huỷ', style: 'cancel' },
            { text: 'Xoá khoá', style: 'destructive', onPress: () => setAiSettings({ apiKey: '' }).then(setAi) },
          ])
        }
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.md },
  input: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 11, fontSize: 15 },
  status: { borderRadius: radius.md, padding: space.md, gap: 4 },
  row: { flexDirection: 'row', gap: space.sm },
  toggle: { flexDirection: 'row', alignItems: 'center' },
});
