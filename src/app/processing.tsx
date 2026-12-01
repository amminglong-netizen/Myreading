import React from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useJobs, useLibrary, type JobState } from '@/stores';
import { cancelProcessing, retryBook } from '@/services/processing';
import { downloadMore } from '@/services/webImport';
import { BookCover } from '@/ui/BookCover';
import { Button, Card, EmptyState, ProgressBar, Txt } from '@/ui/components';
import { formatBytes } from '@/ui/format';
import { space, useAppColors } from '@/ui/theme';

const STAGE_LABEL: Record<JobState['stage'], string> = {
  queued: 'Đang chờ',
  copying: 'Đang sao chép tệp',
  downloading: 'Đang tải chương từ web',
  opening: 'Đang mở tệp',
  extracting: 'Đang trích xuất văn bản',
  rendering: 'Đang tạo ảnh bìa',
  ocr: 'Đang nhận dạng chữ (OCR)',
  detecting: 'Đang nhận diện chương',
  done: 'Hoàn tất',
  error: 'Lỗi',
  needs_ocr: 'Cần OCR',
  ocr_review: 'Chờ kiểm tra OCR',
};

export default function ProcessingScreen() {
  const c = useAppColors();
  const { jobs, order, clearFinished } = useJobs();
  const books = useLibrary((s) => s.books);
  const list = order.map((id) => jobs[id]).filter(Boolean);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <FlatList
        data={list}
        keyExtractor={(j) => j.bookId}
        contentContainerStyle={{ padding: space.lg, gap: space.md, flexGrow: 1 }}
        ListEmptyComponent={<EmptyState icon="checkmark-done-outline" title="Không có tác vụ" message="Các ebook mới nhập sẽ hiện ở đây trong lúc được xử lý." />}
        ListFooterComponent={
          list.some((j) => j.stage === 'done') ? <Button title="Ẩn các mục đã xong" kind="ghost" onPress={clearFinished} /> : undefined
        }
        renderItem={({ item }) => {
          const book = books.find((b) => b.id === item.bookId);
          const indeterminate = item.total === 0 || ['detecting', 'copying', 'queued', 'rendering'].includes(item.stage);
          const value = indeterminate ? 0 : item.done / item.total;
          const running = !['done', 'error', 'needs_ocr', 'ocr_review'].includes(item.stage);
          return (
            <Card style={{ gap: space.md }}>
              <View style={styles.head}>
                <BookCover title={book?.title ?? item.title} coverPath={book?.coverPath} width={44} format={book?.format} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt variant="headline" numberOfLines={2}>
                    {book?.title ?? item.title}
                  </Txt>
                  <Txt variant="caption">
                    {[book?.format?.toUpperCase(), book ? formatBytes(book.fileSize) : null, book?.pageCount ? `${book.pageCount} trang` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </Txt>
                </View>
                {item.stage === 'done' ? <Ionicons name="checkmark-circle" size={24} color={c.success} /> : null}
                {item.stage === 'error' ? <Ionicons name="alert-circle" size={24} color={c.danger} /> : null}
              </View>
              <View style={{ gap: 6 }}>
                <View style={styles.stageRow}>
                  <Txt variant="callout" color={item.stage === 'error' ? c.danger : c.text}>
                    {STAGE_LABEL[item.stage]}
                  </Txt>
                  {!indeterminate && item.total > 0 && item.stage !== 'opening' ? (
                    <Txt variant="caption">
                      {item.done}/{item.total}
                    </Txt>
                  ) : null}
                </View>
                {running ? <ProgressBar value={indeterminate ? 0.08 : value} /> : null}
                {item.error ? <Txt variant="caption" color={c.danger}>{item.error}</Txt> : null}
                {item.message && !item.error ? <Txt variant="caption">{item.message}</Txt> : null}
              </View>
              <View style={styles.actions}>
                {item.stage === 'done' ? (
                  <Button compact title="Đọc ngay" icon="book-outline" onPress={() => router.push({ pathname: '/reader/[id]', params: { id: item.bookId } })} />
                ) : null}
                {item.stage === 'needs_ocr' || item.stage === 'ocr_review' ? (
                  <Button compact title={item.stage === 'ocr_review' ? 'Kiểm tra OCR' : 'Chạy OCR'} icon="scan-outline" onPress={() => router.push({ pathname: '/book/[id]/ocr', params: { id: item.bookId } })} />
                ) : null}
                {item.stage === 'error' && book ? (
                  <Button
                    compact
                    kind="secondary"
                    title={book.format === 'web' ? 'Tải tiếp' : 'Thử lại'}
                    icon="refresh"
                    onPress={() => (book.format === 'web' ? downloadMore(item.bookId, Math.max(10, item.total - item.done)).catch(() => undefined) : retryBook(item.bookId))}
                  />
                ) : null}
                {running && item.stage !== 'queued' ? <Button compact kind="ghost" title="Huỷ" onPress={() => cancelProcessing(item.bookId)} /> : null}
                {book ? <Button compact kind="ghost" title="Chi tiết" onPress={() => router.push({ pathname: '/book/[id]', params: { id: item.bookId } })} /> : null}
              </View>
            </Card>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', gap: space.md, alignItems: 'center' },
  stageRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
