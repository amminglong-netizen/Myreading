import React, { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Alert } from '@/ui/alert';
import { copyText } from '@/ui/clipboard';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { BookmarksRepo, ChaptersRepo } from '@/storage/repositories';
import type { Bookmark, ChapterMeta } from '@/storage/models';
import { Button, EmptyState, IconButton, Segmented, Sheet, Txt } from '@/ui/components';
import { formatPercent, relativeTime } from '@/ui/format';
import { radius, space, useAppColors } from '@/ui/theme';

type Filter = 'all' | 'bookmark' | 'highlight';

export default function BookmarksScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useAppColors();
  const [items, setItems] = useState<Bookmark[]>([]);
  const [chapters, setChapters] = useState<Map<string, ChapterMeta>>(new Map());
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<Bookmark | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const [bms, chs] = await Promise.all([BookmarksRepo.list(id), ChaptersRepo.listMeta(id)]);
    setItems(bms);
    setChapters(new Map(chs.map((ch) => [ch.id, ch])));
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const data = items.filter((b) => filter === 'all' || b.kind === filter);

  const remove = (b: Bookmark) =>
    Alert.alert('Xoá?', b.kind === 'highlight' ? 'Xoá đoạn đánh dấu này?' : 'Xoá dấu trang này?', [
      { text: 'Huỷ', style: 'cancel' },
      { text: 'Xoá', style: 'destructive', onPress: async () => { await BookmarksRepo.remove(b.id); await load(); } },
    ]);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ padding: space.lg, paddingBottom: space.sm }}>
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: `Tất cả (${items.length})` },
            { value: 'bookmark', label: 'Dấu trang', icon: 'bookmark-outline' },
            { value: 'highlight', label: 'Đánh dấu', icon: 'color-wand-outline' },
          ]}
        />
      </View>
      <FlatList
        data={data}
        keyExtractor={(b) => b.id}
        contentContainerStyle={{ padding: space.lg, gap: space.md, flexGrow: 1 }}
        ListEmptyComponent={
          <EmptyState
            icon="bookmark-outline"
            title="Chưa có dấu trang"
            message="Trong khi đọc, chạm nút dấu trang để lưu vị trí, hoặc bôi đen một đoạn và chọn “Đánh dấu”."
          />
        }
        renderItem={({ item }) => {
          const ch = chapters.get(item.chapterId);
          return (
            <Pressable
              onPress={() =>
                router.push({
                  pathname: '/reader/[id]',
                  params: { id, chapter: String(ch?.idx ?? item.chapterIdx), paragraph: String(item.paragraph), offset: String(item.charOffset) },
                })
              }
              style={({ pressed }) => [styles.card, { backgroundColor: c.surface, borderColor: c.border, opacity: pressed ? 0.8 : 1 }]}>
              <View style={styles.head}>
                <Ionicons name={item.kind === 'highlight' ? 'color-wand' : 'bookmark'} size={16} color={c.accent} />
                <Txt variant="caption" style={{ flex: 1 }} numberOfLines={1}>
                  {ch?.title ?? 'Chương đã thay đổi'} · {item.percent !== null ? formatPercent(item.percent) : ''}
                </Txt>
                <IconButton name="create-outline" label="Ghi chú" size={18} color={c.textSecondary} onPress={() => { setNote(item.note ?? ''); setEditing(item); }} />
                <IconButton name="copy-outline" label="Sao chép" size={18} color={c.textSecondary} onPress={() => { copyText(item.excerpt).catch(() => undefined); }} />
                <IconButton name="trash-outline" label="Xoá" size={18} color={c.danger} onPress={() => remove(item)} />
              </View>
              <Txt variant="callout" numberOfLines={4} style={item.kind === 'highlight' ? { backgroundColor: c.accentSoft, borderRadius: 4 } : undefined}>
                {item.excerpt}
              </Txt>
              {item.note ? (
                <Txt variant="caption" color={c.text} style={{ fontStyle: 'italic' }}>
                  “{item.note}”
                </Txt>
              ) : null}
              <Txt variant="caption">{relativeTime(item.createdAt)}</Txt>
            </Pressable>
          );
        }}
      />
      <Sheet visible={!!editing} onClose={() => setEditing(null)} title="Ghi chú">
        <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
          <TextInput
            value={note}
            onChangeText={setNote}
            multiline
            autoFocus
            placeholder="Viết ghi chú cho vị trí này"
            placeholderTextColor={c.textTertiary}
            style={[styles.input, { backgroundColor: c.surfaceAlt, color: c.text }]}
          />
          <Button
            title="Lưu ghi chú"
            onPress={async () => {
              if (editing) await BookmarksRepo.updateNote(editing.id, note.trim() || null);
              setEditing(null);
              await load();
            }}
          />
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  input: { borderRadius: radius.md, padding: space.md, fontSize: 16, minHeight: 110, textAlignVertical: 'top' },
});
