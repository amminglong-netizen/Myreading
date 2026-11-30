import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useJobs, useLibrary, type FilterKey, type SortKey } from '@/stores';
import type { Book } from '@/storage/models';
import { foldForSearch } from '@/core/text/unicode';
import { BookCover } from '@/ui/BookCover';
import { Badge, Button, EmptyState, IconButton, ProgressBar, Segmented, Txt } from '@/ui/components';
import { formatPercent, relativeTime } from '@/ui/format';
import { radius, space, useAppColors } from '@/ui/theme';
import { openBook } from '@/ui/nav';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'Tất cả' },
  { key: 'reading', label: 'Đang đọc' },
  { key: 'unread', label: 'Chưa đọc' },
  { key: 'finished', label: 'Đã xong' },
  { key: 'favorites', label: 'Yêu thích' },
];

function statusBadge(b: Book): { text: string; tone: 'accent' | 'warning' | 'danger' } | null {
  switch (b.status) {
    case 'ready':
      return null;
    case 'error':
      return { text: 'Lỗi', tone: 'danger' };
    case 'needs_ocr':
      return { text: 'Cần OCR', tone: 'warning' };
    case 'ocr_review':
      return { text: 'Kiểm tra OCR', tone: 'warning' };
    default:
      return { text: 'Đang xử lý', tone: 'accent' };
  }
}

export default function LibraryScreen() {
  const c = useAppColors();
  const insets = useSafeAreaInsets();
  const { books, prefs, setPrefs } = useLibrary();
  const jobs = useJobs();
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const activeJobs = jobs.order.filter((id) => !['done', 'error', 'needs_ocr', 'ocr_review'].includes(jobs.jobs[id]?.stage));

  const filtered = useMemo(() => {
    const q = foldForSearch(query);
    let list = books.filter((b) => {
      if (q && !foldForSearch(`${b.title} ${b.author ?? ''}`).includes(q)) return false;
      switch (prefs.filter) {
        case 'reading':
          return !!b.lastReadAt && !b.finished;
        case 'unread':
          return !b.lastReadAt;
        case 'finished':
          return b.finished;
        case 'favorites':
          return b.favorite;
        default:
          return true;
      }
    });
    const sorters: Record<SortKey, (a: Book, b: Book) => number> = {
      recent: (a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0) || b.createdAt - a.createdAt,
      added: (a, b) => b.createdAt - a.createdAt,
      title: (a, b) => a.title.localeCompare(b.title, 'vi'),
    };
    list = [...list].sort(sorters[prefs.sort]);
    return list;
  }, [books, query, prefs]);

  const continueBook = useMemo(
    () => books.filter((b) => b.status === 'ready' && b.lastReadAt && !b.finished).sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0))[0],
    [books],
  );
  const recentlyAdded = useMemo(() => [...books].sort((a, b) => b.createdAt - a.createdAt).slice(0, 10), [books]);
  const favorites = useMemo(() => books.filter((b) => b.favorite), [books]);
  const showShelves = !query && prefs.filter === 'all' && books.length > 0;

  const header = (
    <View>
      <View style={[styles.topBar, { paddingTop: insets.top + space.sm }]}>
        <Txt variant="display">Thư viện</Txt>
        <View style={styles.topActions}>
          <IconButton name={searching ? 'close' : 'search'} label="Tìm kiếm" onPress={() => { setSearching(!searching); setQuery(''); }} />
          <IconButton name="text-outline" label="Cài đặt đọc" onPress={() => router.push('/settings')} />
          <IconButton name="add" label="Nhập ebook" onPress={() => router.push('/import')} color={c.accent} size={26} />
        </View>
      </View>

      {searching ? (
        <View style={[styles.search, { backgroundColor: c.surfaceAlt }]}>
          <Ionicons name="search" size={18} color={c.textSecondary} />
          <TextInput
            autoFocus
            value={query}
            onChangeText={setQuery}
            placeholder="Tìm theo tên truyện, tác giả"
            placeholderTextColor={c.textTertiary}
            style={[styles.searchInput, { color: c.text }]}
            returnKeyType="search"
            clearButtonMode="while-editing"
          />
        </View>
      ) : null}

      {activeJobs.length > 0 ? (
        <Pressable onPress={() => router.push('/processing')} style={[styles.jobsBanner, { backgroundColor: c.accentSoft }]}>
          <Ionicons name="sync" size={18} color={c.accent} />
          <Txt variant="callout" color={c.accent} style={{ flex: 1 }}>
            Đang xử lý {activeJobs.length} ebook…
          </Txt>
          <Ionicons name="chevron-forward" size={16} color={c.accent} />
        </Pressable>
      ) : null}

      {showShelves && continueBook ? (
        <Pressable
          onPress={() => openBook(continueBook)}
          style={({ pressed }) => [styles.continue, { backgroundColor: c.surface, borderColor: c.border, opacity: pressed ? 0.85 : 1 }]}>
          <BookCover title={continueBook.title} author={continueBook.author} coverPath={continueBook.coverPath} width={64} format={continueBook.format} />
          <View style={{ flex: 1, gap: 6 }}>
            <Txt variant="label">Đọc tiếp</Txt>
            <Txt variant="headline" numberOfLines={2}>
              {continueBook.title}
            </Txt>
            <ProgressBar value={continueBook.percent} />
            <Txt variant="caption">
              {formatPercent(continueBook.percent)} · {relativeTime(continueBook.lastReadAt)}
            </Txt>
          </View>
          <View style={[styles.playBtn, { backgroundColor: c.accent }]}>
            <Ionicons name="book" size={20} color={c.accentText} />
          </View>
        </Pressable>
      ) : null}

      {showShelves && favorites.length > 0 ? <Shelf title="Yêu thích" books={favorites} /> : null}
      {showShelves && books.length > 3 ? <Shelf title="Mới thêm gần đây" books={recentlyAdded} /> : null}

      {books.length > 0 ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {FILTERS.map((f) => {
              const active = prefs.filter === f.key;
              return (
                <Pressable
                  key={f.key}
                  onPress={() => setPrefs({ filter: f.key })}
                  style={[styles.chip, { backgroundColor: active ? c.text : c.surfaceAlt }]}>
                  <Txt variant="caption" color={active ? c.bg : c.textSecondary} style={{ fontWeight: '600' }}>
                    {f.label}
                  </Txt>
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={{ paddingHorizontal: space.lg, marginBottom: space.sm }}>
            <Segmented<SortKey>
              value={prefs.sort}
              onChange={(sort) => setPrefs({ sort })}
              options={[
                { value: 'recent', label: 'Đọc gần đây' },
                { value: 'added', label: 'Mới thêm' },
                { value: 'title', label: 'Tên A–Z' },
              ]}
            />
          </View>
        </>
      ) : null}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <FlatList
        data={filtered}
        keyExtractor={(b) => b.id}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: insets.bottom + space.xxl, flexGrow: 1 }}
        renderItem={({ item }) => <BookRow book={item} />}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          books.length === 0 ? (
            <EmptyState
              icon="library-outline"
              title="Thư viện đang trống"
              message="Nhập ebook PDF, EPUB, TXT hoặc DOCX từ thiết bị. Nội dung được tách chương tự động và đọc được hoàn toàn offline."
              action={<Button title="Nhập ebook" icon="add" onPress={() => router.push('/import')} style={{ marginTop: space.sm }} />}
            />
          ) : (
            <EmptyState icon="search-outline" title="Không có kết quả" message="Thử từ khoá hoặc bộ lọc khác." />
          )
        }
      />
    </View>
  );
}

function Shelf({ title, books }: { title: string; books: Book[] }) {
  return (
    <View style={{ marginTop: space.lg }}>
      <Txt variant="headline" style={{ paddingHorizontal: space.lg, marginBottom: space.sm }}>
        {title}
      </Txt>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: space.lg, gap: space.md }}>
        {books.map((b) => (
          <Pressable key={b.id} onPress={() => openBook(b)} onLongPress={() => router.push({ pathname: '/book/[id]', params: { id: b.id } })} style={{ width: 96 }}>
            <BookCover title={b.title} author={b.author} coverPath={b.coverPath} width={96} format={b.format} />
            <Txt variant="caption" numberOfLines={2} style={{ marginTop: 6 }}>
              {b.title}
            </Txt>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

function BookRow({ book }: { book: Book }) {
  const c = useAppColors();
  const badge = statusBadge(book);
  return (
    <Pressable
      onPress={() => openBook(book)}
      onLongPress={() => router.push({ pathname: '/book/[id]', params: { id: book.id } })}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.surfaceAlt }]}>
      <BookCover title={book.title} author={book.author} coverPath={book.coverPath} width={58} format={book.format} />
      <View style={{ flex: 1, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Txt variant="headline" numberOfLines={2} style={{ flex: 1 }}>
            {book.title}
          </Txt>
          {book.favorite ? <Ionicons name="star" size={14} color={c.accent} /> : null}
        </View>
        {book.author ? (
          <Txt variant="caption" numberOfLines={1}>
            {book.author}
          </Txt>
        ) : null}
        {badge ? (
          <Badge text={badge.text} tone={badge.tone} />
        ) : (
          <>
            <Txt variant="caption">
              {book.chapterCount} chương{book.pageCount ? ` · ${book.pageCount} trang` : ''} · {relativeTime(book.lastReadAt)}
            </Txt>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <ProgressBar value={book.percent} height={3} />
              </View>
              <Txt variant="caption" style={{ minWidth: 34, textAlign: 'right' }}>
                {book.finished ? 'Xong' : formatPercent(book.percent)}
              </Txt>
            </View>
          </>
        )}
      </View>
      <IconButton
        name="ellipsis-horizontal"
        label="Chi tiết sách"
        color={c.textSecondary}
        onPress={() => router.push({ pathname: '/book/[id]', params: { id: book.id } })}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  topBar: { paddingHorizontal: space.lg, paddingBottom: space.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  topActions: { flexDirection: 'row', alignItems: 'center' },
  search: {
    marginHorizontal: space.lg,
    marginBottom: space.sm,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  searchInput: { flex: 1, fontSize: 16, paddingVertical: 10 },
  jobsBanner: {
    marginHorizontal: space.lg,
    marginBottom: space.sm,
    borderRadius: radius.md,
    padding: space.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  continue: {
    marginHorizontal: space.lg,
    marginTop: space.sm,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.md,
    flexDirection: 'row',
    gap: space.md,
    alignItems: 'center',
  },
  playBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  chips: { paddingHorizontal: space.lg, gap: space.sm, paddingTop: space.xl, paddingBottom: space.md },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18 },
  row: { flexDirection: 'row', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, alignItems: 'center' },
});
