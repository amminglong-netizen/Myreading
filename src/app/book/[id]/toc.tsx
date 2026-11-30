import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { BooksRepo, ChaptersRepo, ProgressRepo } from '@/storage/repositories';
import type { ChapterMeta } from '@/storage/models';
import { TocList } from '@/ui/TocList';
import { IconButton } from '@/ui/components';
import { useAppColors } from '@/ui/theme';

export default function TocScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useAppColors();
  const [chapters, setChapters] = useState<ChapterMeta[] | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const [title, setTitle] = useState('Mục lục');

  useFocusEffect(
    useCallback(() => {
      (async () => {
        const [chs, p, b] = await Promise.all([ChaptersRepo.listMeta(id), ProgressRepo.get(id), BooksRepo.get(id)]);
        setChapters(chs);
        setCurrent(p ? (chs.find((ch) => ch.id === p.chapterId)?.idx ?? p.chapterIdx) : null);
        if (b) setTitle(b.title);
      })();
    }, [id]),
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen
        options={{
          title,
          headerRight: () => (
            <IconButton name="create-outline" label="Chỉnh sửa chương" color={c.accent} onPress={() => router.push({ pathname: '/book/[id]/edit', params: { id } })} />
          ),
        }}
      />
      {chapters ? (
        <TocList
          chapters={chapters}
          currentIdx={current}
          colors={{ text: c.text, muted: c.textSecondary, accent: c.accent, accentSoft: c.accentSoft, surface: c.surface, border: c.border }}
          onSelect={(ch) => router.push({ pathname: '/reader/[id]', params: { id, chapter: String(ch.idx) } })}
        />
      ) : null}
    </View>
  );
}
