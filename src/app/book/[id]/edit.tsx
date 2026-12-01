import React, { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Alert } from '@/ui/alert';
import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BooksRepo, ChaptersRepo } from '@/storage/repositories';
import type { Book, Chapter, ChapterMeta } from '@/storage/models';
import { addChapter, deleteChapterWithContent, mergeWithNext, removeBoundary, renameChapter, splitAt } from '@/services/chapterEdit';
import { Badge, Button, Divider, IconButton, Row, Sheet, Txt } from '@/ui/components';
import { formatCount } from '@/ui/format';
import { radius, space, useAppColors } from '@/ui/theme';

type Mode = { kind: 'actions'; ch: ChapterMeta } | { kind: 'rename'; ch: ChapterMeta } | { kind: 'split'; ch: Chapter } | { kind: 'add'; after: number } | null;

const ORIGIN: Record<string, string> = {
  heading: 'Tiêu đề',
  outline: 'Bookmark PDF',
  numeric: 'Số',
  'auto-split': 'Tự chia',
  'front-matter': 'Mở đầu',
  single: 'Toàn văn',
  manual: 'Thủ công',
  toc: 'Mục lục',
};

export default function EditChaptersScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useAppColors();
  const insets = useSafeAreaInsets();
  const [book, setBook] = useState<Book | null>(null);
  const [chapters, setChapters] = useState<ChapterMeta[]>([]);
  const [mode, setMode] = useState<Mode>(null);
  const [text, setText] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [b, chs] = await Promise.all([BooksRepo.get(id), ChaptersRepo.listMeta(id)]);
    setBook(b);
    setChapters(chs);
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      setMode(null);
      await load();
    } catch (e) {
      Alert.alert('Không thực hiện được', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const openSplit = async (meta: ChapterMeta) => {
    const ch = await ChaptersRepo.getById(meta.id);
    if (!ch) return;
    if (ch.paragraphs.length < 2) {
      Alert.alert('Không thể tách', 'Chương này chỉ có một đoạn văn.');
      return;
    }
    setText('');
    setMode({ kind: 'split', ch });
  };

  const inputStyle = [styles.input, { backgroundColor: c.surfaceAlt, color: c.text }];

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <IconButton name="add" label="Thêm chương" color={c.accent} onPress={() => { setText(''); setBody(''); setMode({ kind: 'add', after: chapters.length - 1 }); }} />
          ),
        }}
      />
      <FlatList
        data={chapters}
        keyExtractor={(ch) => ch.id}
        ItemSeparatorComponent={() => <Divider inset={space.lg} />}
        contentContainerStyle={{ paddingBottom: insets.bottom + space.xl }}
        ListHeaderComponent={
          <View style={{ padding: space.lg, gap: space.sm }}>
            <Txt variant="callout" color={c.textSecondary}>
              Chạm vào một chương để đổi tên, gộp, tách hoặc xoá. Gộp và xoá ranh giới không làm mất nội dung.
            </Txt>
            {book?.warnings
              .filter((w) => ['number-gap', 'number-duplicate', 'auto-split', 'no-headings', 'toc-skipped'].includes(w.code))
              .slice(0, 8)
              .map((w, i) => (
                <Txt key={i} variant="caption" color={c.warning}>
                  • {w.message}
                </Txt>
              ))}
          </View>
        }
        renderItem={({ item }) => (
          <Pressable onPress={() => setMode({ kind: 'actions', ch: item })} style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.surfaceAlt }]}>
            <Txt variant="caption" style={{ width: 40 }}>
              {item.idx + 1}
            </Txt>
            <View style={{ flex: 1, gap: 4 }}>
              <Txt variant="callout" numberOfLines={2}>
                {item.title}
              </Txt>
              <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                <Txt variant="caption">
                  {formatCount(item.paragraphCount)} đoạn · {formatCount(item.charCount)} ký tự
                </Txt>
                {item.origin && item.origin !== 'heading' ? <Badge text={ORIGIN[item.origin] ?? item.origin} /> : null}
                {item.paragraphCount === 0 ? <Badge text="Trống" tone="warning" /> : null}
              </View>
            </View>
          </Pressable>
        )}
      />

      <Sheet visible={mode?.kind === 'actions'} onClose={() => setMode(null)} title={mode?.kind === 'actions' ? mode.ch.title : ''}>
        {mode?.kind === 'actions' ? (
          <View>
            <Row icon="create-outline" title="Đổi tên chương" onPress={() => { setText(mode.ch.title); setMode({ kind: 'rename', ch: mode.ch }); }} />
            <Row icon="cut-outline" title="Tách chương…" subtitle="Chọn đoạn văn bắt đầu chương mới" onPress={() => openSplit(mode.ch)} />
            {mode.ch.idx < chapters.length - 1 ? (
              <Row icon="git-merge-outline" title="Gộp với chương sau" subtitle={chapters[mode.ch.idx + 1]?.title} onPress={() => act(() => mergeWithNext(id, mode.ch.idx))} />
            ) : null}
            {chapters.length > 1 ? (
              <Row
                icon="remove-circle-outline"
                title="Xoá chương nhận diện sai"
                subtitle={mode.ch.idx === 0 ? 'Nội dung được gộp vào chương sau' : 'Nội dung được gộp vào chương trước, không mất chữ'}
                onPress={() => act(() => removeBoundary(id, mode.ch.idx))}
              />
            ) : null}
            <Row icon="add-circle-outline" title="Thêm chương sau chương này" onPress={() => { setText(''); setBody(''); setMode({ kind: 'add', after: mode.ch.idx }); }} />
            {chapters.length > 1 ? (
              <Row
                icon="trash-outline"
                destructive
                title="Xoá chương và nội dung"
                onPress={() =>
                  Alert.alert('Xoá cả nội dung?', `Toàn bộ chữ trong “${mode.ch.title}” sẽ bị xoá khỏi sách.`, [
                    { text: 'Huỷ', style: 'cancel' },
                    { text: 'Xoá', style: 'destructive', onPress: () => act(() => deleteChapterWithContent(id, mode.ch.idx)) },
                  ])
                }
              />
            ) : null}
          </View>
        ) : null}
      </Sheet>

      <Sheet visible={mode?.kind === 'rename'} onClose={() => setMode(null)} title="Đổi tên chương">
        {mode?.kind === 'rename' ? (
          <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
            <TextInput value={text} onChangeText={setText} autoFocus style={inputStyle} placeholder="Ví dụ: Chương 12: Gió núi" placeholderTextColor={c.textTertiary} />
            <Button title="Lưu" loading={busy} onPress={() => act(() => renameChapter(id, mode.ch.id, text))} />
          </View>
        ) : null}
      </Sheet>

      <Sheet visible={mode?.kind === 'add'} onClose={() => setMode(null)} title="Thêm chương">
        {mode?.kind === 'add' ? (
          <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
            <TextInput value={text} onChangeText={setText} style={inputStyle} placeholder="Tên chương" placeholderTextColor={c.textTertiary} />
            <TextInput
              value={body}
              onChangeText={setBody}
              multiline
              style={[inputStyle, { minHeight: 140, textAlignVertical: 'top' }]}
              placeholder="Nội dung (mỗi dòng là một đoạn văn) — có thể để trống"
              placeholderTextColor={c.textTertiary}
            />
            <Button title="Thêm" loading={busy} onPress={() => act(() => addChapter(id, mode.after, text, body))} />
          </View>
        ) : null}
      </Sheet>

      <Sheet visible={mode?.kind === 'split'} onClose={() => setMode(null)} title="Tách chương" height="85%">
        {mode?.kind === 'split' ? (
          <View style={{ flex: 1 }}>
            <View style={{ paddingHorizontal: space.lg, gap: space.sm, paddingBottom: space.sm }}>
              <Txt variant="caption">Tên chương mới (để trống: dùng đoạn được chọn nếu ngắn)</Txt>
              <TextInput value={text} onChangeText={setText} style={inputStyle} placeholder="Ví dụ: Chương 5" placeholderTextColor={c.textTertiary} />
              <Txt variant="caption">Chạm vào đoạn văn sẽ mở đầu chương mới:</Txt>
            </View>
            <FlatList
              data={mode.ch.paragraphs.map((p, i) => ({ p, i })).slice(1)}
              keyExtractor={(x) => String(x.i)}
              initialNumToRender={30}
              renderItem={({ item }) => (
                <Pressable
                  disabled={busy}
                  onPress={() =>
                    Alert.alert('Tách tại đây?', item.p.slice(0, 140), [
                      { text: 'Huỷ', style: 'cancel' },
                      { text: 'Tách', onPress: () => act(() => splitAt(id, mode.ch.id, item.i, text)) },
                    ])
                  }
                  style={({ pressed }) => [styles.para, { borderColor: c.border }, pressed && { backgroundColor: c.accentSoft }]}>
                  <Txt variant="caption" style={{ width: 36 }}>
                    #{item.i + 1}
                  </Txt>
                  <Txt variant="callout" numberOfLines={3} style={{ flex: 1 }}>
                    {item.p}
                  </Txt>
                </Pressable>
              )}
            />
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', paddingHorizontal: space.lg, paddingVertical: space.md, alignItems: 'center' },
  input: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 12, fontSize: 16 },
  para: { flexDirection: 'row', paddingHorizontal: space.lg, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
});
