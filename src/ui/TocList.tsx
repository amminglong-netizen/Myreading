/** Virtualised table of contents (handles books with thousands of chapters). */
import React, { useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { ChapterMeta } from '../storage/models';
import { foldForSearch } from '../core/text/unicode';
import { radius, space } from './theme';
import { Txt } from './components';

export interface TocColors {
  text: string;
  muted: string;
  accent: string;
  accentSoft: string;
  surface: string;
  border: string;
}

const ROW_H = 58;

export function TocList({
  chapters,
  currentIdx,
  onSelect,
  colors,
  header,
}: {
  chapters: ChapterMeta[];
  currentIdx: number | null;
  onSelect: (ch: ChapterMeta) => void;
  colors: TocColors;
  header?: React.ReactNode;
}) {
  const [query, setQuery] = useState('');
  const listRef = useRef<FlatList<ChapterMeta>>(null);
  const data = useMemo(() => {
    const q = foldForSearch(query);
    if (!q) return chapters;
    const asNumber = /^\d+$/.test(q) ? parseInt(q, 10) : null;
    return chapters.filter((ch) => (asNumber !== null && ch.number === asNumber) || foldForSearch(ch.title).includes(q));
  }, [chapters, query]);
  const readCount = useMemo(() => chapters.filter((c) => c.readAt).length, [chapters]);
  const initialIndex = !query && currentIdx !== null && currentIdx > 3 ? Math.max(0, currentIdx - 3) : 0;

  return (
    <View style={{ flex: 1 }}>
      {header}
      <View style={[styles.search, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Ionicons name="search" size={16} color={colors.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={`Tìm trong ${chapters.length} chương (tên hoặc số)`}
          placeholderTextColor={colors.muted}
          style={[styles.input, { color: colors.text }]}
          clearButtonMode="while-editing"
        />
      </View>
      <Txt variant="caption" color={colors.muted} style={{ paddingHorizontal: space.lg, paddingBottom: space.xs }}>
        Đã đọc {readCount}/{chapters.length} chương
      </Txt>
      <FlatList
        ref={listRef}
        data={data}
        keyExtractor={(c) => c.id}
        initialScrollIndex={initialIndex < data.length ? initialIndex : 0}
        getItemLayout={(_d, index) => ({ length: ROW_H, offset: ROW_H * index, index })}
        initialNumToRender={20}
        windowSize={11}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => {
          const current = item.idx === currentIdx;
          return (
            <Pressable
              onPress={() => onSelect(item)}
              style={({ pressed }) => [
                styles.row,
                { height: ROW_H },
                current && { backgroundColor: colors.accentSoft },
                pressed && { opacity: 0.6 },
              ]}>
              <View style={styles.marker}>
                {current ? (
                  <Ionicons name="bookmark" size={14} color={colors.accent} />
                ) : item.readAt ? (
                  <Ionicons name="checkmark" size={14} color={colors.muted} />
                ) : (
                  <View style={[styles.dot, { backgroundColor: colors.accent }]} />
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Txt
                  variant="callout"
                  numberOfLines={1}
                  color={current ? colors.accent : item.readAt ? colors.muted : colors.text}
                  style={current ? { fontWeight: '600' } : undefined}>
                  {item.title}
                </Txt>
                <Txt variant="caption" color={colors.muted} numberOfLines={1}>
                  {[item.volume, item.startPage && item.origin !== 'web' ? `tr. ${item.startPage}` : null, `${Math.max(1, Math.round(item.charCount / 1000))}k ký tự`]
                    .filter(Boolean)
                    .join(' · ')}
                </Txt>
              </View>
            </Pressable>
          );
        }}
        onScrollToIndexFailed={() => undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  search: {
    marginHorizontal: space.lg,
    marginBottom: space.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  input: { flex: 1, fontSize: 15, paddingVertical: 9 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, gap: space.md },
  marker: { width: 16, alignItems: 'center' },
  dot: { width: 6, height: 6, borderRadius: 3, opacity: 0.5 },
});
