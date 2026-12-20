import React, { useCallback, useEffect, useState } from 'react';
import { Linking, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Alert } from '@/ui/alert';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BooksRepo, ChaptersRepo, ProgressRepo } from '@/storage/repositories';
import type { Book, ChapterMeta, Progress } from '@/storage/models';
import { useJobs, useLibrary } from '@/stores';
import { deleteBook, redetectChapters, reprocessBook, retryBook } from '@/services/processing';
import { downloadMore, lastSourceNumber } from '@/services/webImport';
import { getNextLink } from '@/services/webBooks';
import { applyAppend, pickChapterFile, previewAppend, readChapterFile, type AppendPreview } from '@/services/appendChapters';
import { formatRanges } from '@/core/chapters/append';
import { BookCover } from '@/ui/BookCover';
import { Badge, Button, Card, Divider, EmptyState, IconButton, ProgressBar, Row, Segmented, Sheet, Txt } from '@/ui/components';
import { formatBytes, formatCount, formatPercent, readingMinutes, relativeTime } from '@/ui/format';
import { radius, space, useAppColors } from '@/ui/theme';

export default function BookDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useAppColors();
  const insets = useSafeAreaInsets();
  const job = useJobs((s) => s.jobs[id]);
  const [book, setBook] = useState<Book | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [current, setCurrent] = useState<ChapterMeta | null>(null);
  const [editing, setEditing] = useState(false);
  const [more, setMore] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [append, setAppend] = useState<AppendPreview | null>(null);
  const [appendMsg, setAppendMsg] = useState<string | null>(null);
  const [dupMode, setDupMode] = useState<'skip' | 'replace'>('skip');

  const load = useCallback(async () => {
    const b = await BooksRepo.get(id);
    if (!b) {
      setMissing(true);
      return;
    }
    setBook(b);
    const p = await ProgressRepo.get(id);
    setProgress(p);
    if (p && b.status === 'ready') {
      const chs = await ChaptersRepo.listMeta(id);
      setCurrent(chs.find((ch) => ch.id === p.chapterId) ?? chs[p.chapterIdx] ?? null);
    } else setCurrent(null);
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  // Live refresh while the book is processing (library store changes come from the processing service).
  useEffect(
    () =>
      useLibrary.subscribe((state, prev) => {
        const a = state.books.find((b) => b.id === id);
        const b = prev.books.find((x) => x.id === id);
        if (a?.status !== b?.status || a?.chapterCount !== b?.chapterCount || a?.coverPath !== b?.coverPath || a?.title !== b?.title) void load();
      }),
    [id, load],
  );

  if (missing) {
    return <EmptyState icon="trash-outline" title="Sách không còn tồn tại" message="Có thể sách đã bị xoá." action={<Button title="Về thư viện" onPress={() => router.dismissTo('/')} />} />;
  }
  if (!book) return <View style={{ flex: 1, backgroundColor: c.bg }} />;

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
      await load();
    } catch (e) {
      Alert.alert('Không thực hiện được', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const saveInfo = () =>
    run('info', async () => {
      const t = title.trim();
      if (!t) throw new Error('Tên truyện không được để trống.');
      await BooksRepo.update(book.id, { title: t, author: author.trim() || null });
      await useLibrary.getState().reload();
      setEditing(false);
    });

  const confirmDelete = () =>
    Alert.alert('Xoá sách?', `“${book.title}” cùng tiến độ đọc và dấu trang sẽ bị xoá khỏi máy. Không thể hoàn tác.`, [
      { text: 'Huỷ', style: 'cancel' },
      {
        text: 'Xoá',
        style: 'destructive',
        onPress: async () => {
          await deleteBook(book.id);
          router.dismissTo('/');
        },
      },
    ]);

  const confirmRedetect = () =>
    Alert.alert(
      'Nhận diện lại chương?',
      'Các chỉnh sửa chương thủ công sẽ bị thay bằng kết quả tự động. Dấu trang và vị trí đọc được giữ gần đúng vị trí cũ.',
      [
        { text: 'Huỷ', style: 'cancel' },
        { text: 'Nhận diện lại', onPress: () => run('redetect', () => redetectChapters(book.id)) },
      ],
    );

  // "Nhập thêm chương": read another file, preview, then add its chapters to this book.
  const startAppend = async () => {
    const file = await pickChapterFile().catch(() => null);
    if (!file) return;
    setBusy('append');
    setAppendMsg('Đang đọc tệp…');
    try {
      const read = await readChapterFile(file, setAppendMsg);
      if (!read.chapters.length) throw new Error('Không tìm thấy chương nào trong tệp.');
      setDupMode('skip');
      setAppend(await previewAppend(book.id, read));
    } catch (e) {
      Alert.alert('Không đọc được tệp', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      setAppendMsg(null);
    }
  };

  const confirmAppend = () => {
    const preview = append;
    if (!preview) return;
    run('append', async () => {
      const r = await applyAppend(book.id, preview, dupMode);
      setAppend(null);
      Alert.alert(
        'Đã nhập thêm chương',
        [`Thêm ${r.added} chương${r.replaced ? `, thay ${r.replaced} chương` : ''}.`, `Sách giờ có ${r.total} chương.`].join(' '),
      );
    });
  };

  const confirmReimport = () =>
    Alert.alert('Nhập lại từ tệp gốc?', 'Ứng dụng sẽ trích xuất lại toàn bộ văn bản từ bản sao đã lưu của tệp. Việc này có thể mất vài phút với sách lớn.', [
      { text: 'Huỷ', style: 'cancel' },
      {
        text: 'Nhập lại',
        onPress: () =>
          run('reimport', async () => {
            await reprocessBook(book.id);
            router.push('/processing');
          }),
      },
    ]);

  const confirmReset = () =>
    Alert.alert('Đặt lại tiến độ?', 'Vị trí đọc và trạng thái đã đọc của các chương sẽ được xoá.', [
      { text: 'Huỷ', style: 'cancel' },
      { text: 'Đặt lại', style: 'destructive', onPress: () => run('reset', () => ProgressRepo.reset(book.id).then(() => useLibrary.getState().reload())) },
    ]);

  const ready = book.status === 'ready';
  const web = book.format === 'web';
  const processing = ['queued', 'extracting', 'detecting', 'ocr'].includes(book.status);

  return (
    <>
      <Stack.Screen
        options={{
          title: '',
          headerRight: () => (
            <IconButton
              name={book.favorite ? 'star' : 'star-outline'}
              label={book.favorite ? 'Bỏ yêu thích' : 'Yêu thích'}
              color={c.accent}
              onPress={() =>
                run('fav', async () => {
                  await BooksRepo.update(book.id, { favorite: !book.favorite });
                  await useLibrary.getState().reload();
                })
              }
            />
          ),
        }}
      />
      <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: space.lg, paddingBottom: insets.bottom + space.xxl, gap: space.lg }}>
        <View style={styles.hero}>
          <BookCover title={book.title} author={book.author} coverPath={book.coverPath} width={120} format={book.format} />
          <View style={{ flex: 1, gap: 6 }}>
            <Txt variant="title" selectable>
              {book.title}
            </Txt>
            <Txt variant="callout" color={c.textSecondary}>
              {book.author ?? 'Chưa rõ tác giả'}
            </Txt>
            <Button compact kind="ghost" title="Sửa tên / tác giả" icon="create-outline" style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }} onPress={() => { setTitle(book.title); setAuthor(book.author ?? ''); setEditing(true); }} />
          </View>
        </View>

        {ready ? (
          <Card style={{ gap: space.md }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Txt variant="label">Tiến độ</Txt>
              <Txt variant="caption">{progress ? relativeTime(progress.updatedAt) : 'Chưa đọc'}</Txt>
            </View>
            <ProgressBar value={progress?.percent ?? 0} height={6} />
            <Txt variant="callout">
              {formatPercent(progress?.percent ?? 0)}
              {current ? ` · ${current.title}` : ''}
            </Txt>
            <Button title={progress ? 'Đọc tiếp' : 'Bắt đầu đọc'} icon="book-outline" onPress={() => router.push({ pathname: '/reader/[id]', params: { id: book.id } })} />
          </Card>
        ) : null}

        {processing ? (
          <Card style={{ gap: space.sm }}>
            <Txt variant="headline">Đang xử lý…</Txt>
            {job && job.total > 0 ? <ProgressBar value={job.done / job.total} /> : null}
            <Txt variant="caption">{job?.message ?? book.statusDetail ?? 'Ebook đang được phân tích.'}</Txt>
            <Button compact kind="secondary" title="Xem tiến trình" onPress={() => router.push('/processing')} />
          </Card>
        ) : null}

        {book.status === 'error' ? (
          <Card style={{ gap: space.sm, borderColor: c.danger }}>
            <Txt variant="headline" color={c.danger}>
              Không xử lý được ebook
            </Txt>
            <Txt variant="callout">{book.error ?? 'Lỗi không xác định.'}</Txt>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              {web ? (
                <Button compact title="Tải lại" icon="refresh" onPress={() => run('more', async () => { await downloadMore(book.id, 50); router.push('/processing'); })} />
              ) : (
                <>
                  <Button compact title="Thử lại" icon="refresh" onPress={() => { retryBook(book.id); router.push('/processing'); }} />
                  <Button compact kind="secondary" title="Nhập lại từ đầu" onPress={confirmReimport} />
                </>
              )}
            </View>
          </Card>
        ) : null}

        {book.status === 'needs_ocr' || book.status === 'ocr_review' ? (
          <Card style={{ gap: space.sm }}>
            <Txt variant="headline">{book.status === 'ocr_review' ? 'Kết quả OCR chờ kiểm tra' : 'PDF dạng ảnh (scan)'}</Txt>
            <Txt variant="callout" color={c.textSecondary}>
              {book.status === 'ocr_review'
                ? 'Hãy xem lại văn bản nhận dạng được trước khi lưu thành chương.'
                : 'Tệp không có lớp chữ nên không thể trích xuất văn bản trực tiếp. Dùng OCR để nhận dạng chữ tiếng Việt/Anh từ ảnh trang.'}
            </Txt>
            {book.error ? <Txt variant="caption" color={c.danger}>{book.error}</Txt> : null}
            <Button title={book.status === 'ocr_review' ? 'Kiểm tra kết quả OCR' : 'Chạy OCR'} icon="scan-outline" onPress={() => router.push({ pathname: '/book/[id]/ocr', params: { id: book.id } })} />
          </Card>
        ) : null}

        {book.warnings.length > 0 && ready ? (
          <Card style={{ gap: space.sm }}>
            <Txt variant="label">Ghi chú khi phân tích</Txt>
            {book.warnings.slice(0, 6).map((w, i) => (
              <Txt key={i} variant="caption">
                • {w.message}
              </Txt>
            ))}
            {book.warnings.length > 6 ? <Txt variant="caption">… và {book.warnings.length - 6} ghi chú khác</Txt> : null}
          </Card>
        ) : null}

        <Card style={{ padding: 0, overflow: 'hidden' }}>
          {ready ? (
            <>
              <Row icon="list-outline" title="Mục lục" subtitle={`${formatCount(book.chapterCount)} chương`} onPress={() => router.push({ pathname: '/book/[id]/toc', params: { id: book.id } })} />
              <Divider inset={54} />
              <Row icon="bookmark-outline" title="Dấu trang & đánh dấu" onPress={() => router.push({ pathname: '/book/[id]/bookmarks', params: { id: book.id } })} />
              <Divider inset={54} />
              <Row icon="git-merge-outline" title="Chỉnh sửa chương" subtitle="Đổi tên, gộp, tách, thêm, xoá chương" onPress={() => router.push({ pathname: '/book/[id]/edit', params: { id: book.id } })} />
              <Divider inset={54} />
              {book.format === 'pdf' && book.warnings.some((w) => w.message.includes('không có lớp chữ')) ? (
                <>
                  <Row icon="scan-outline" title="OCR các trang thiếu chữ" onPress={() => router.push({ pathname: '/book/[id]/ocr', params: { id: book.id } })} />
                  <Divider inset={54} />
                </>
              ) : null}
              {web ? (
                <Row
                  icon="cloud-download-outline"
                  title="Tải thêm chương mới"
                  subtitle="Tải tiếp các chương sau chương cuối đã có"
                  onPress={async () => setMore((await lastSourceNumber(book.id)) ?? 0)}
                />
              ) : (
                <Row icon="sparkles-outline" title="Nhận diện lại chương" subtitle="Dùng văn bản đã lưu, không cần đọc lại tệp" onPress={confirmRedetect} right={busy === 'redetect' ? <Badge text="Đang chạy" tone="accent" /> : undefined} />
              )}
              <Divider inset={54} />
            </>
          ) : null}
          {ready ? (
            <>
              <Row
                icon="add-circle-outline"
                title="Nhập thêm chương"
                subtitle={busy === 'append' && appendMsg ? appendMsg : 'Thêm chương từ tệp khác (DOCX, TXT, EPUB, PDF, .novel.json)'}
                onPress={busy ? undefined : startAppend}
                right={busy === 'append' ? <Badge text="Đang đọc" tone="accent" /> : undefined}
              />
              <Divider inset={54} />
            </>
          ) : null}
          {!web ? <Row icon="refresh-outline" title="Nhập lại từ tệp gốc" onPress={confirmReimport} /> : null}
          {ready ? (
            <>
              <Divider inset={54} />
              <Row icon="arrow-undo-outline" title="Đặt lại tiến độ đọc" onPress={confirmReset} />
            </>
          ) : null}
          <Divider inset={54} />
          <Row icon="trash-outline" title="Xoá sách" destructive onPress={confirmDelete} />
        </Card>

        <Card style={{ gap: 10 }}>
          <Txt variant="label">Thông tin tệp</Txt>
          {web ? (
            <Info label="Nguồn" value={book.sourceUrl ? book.sourceUrl.replace('{n}', '…') : book.fileName} />
          ) : (
            <>
              <Info label="Tên tệp" value={book.fileName} />
              <Info label="Dung lượng" value={formatBytes(book.fileSize)} />
            </>
          )}
          <Info label="Định dạng" value={web ? 'Web' : book.format.toUpperCase()} />
          {book.pageCount ? <Info label="Số trang" value={formatCount(book.pageCount)} /> : null}
          {ready ? <Info label="Số chương" value={formatCount(book.chapterCount)} /> : null}
          {ready ? <Info label="Độ dài" value={`${formatCount(book.totalChars)} ký tự · ~${readingMinutes(book.totalChars)}`} /> : null}
          <Info label="Đã thêm" value={new Date(book.createdAt).toLocaleDateString('vi-VN')} />
          <Info label="Đọc gần nhất" value={relativeTime(book.lastReadAt)} />
        </Card>
      </ScrollView>

      <Sheet visible={more !== null} onClose={() => setMore(null)} title="Tải thêm chương">
        <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
          <Txt variant="callout" color={c.textSecondary}>
            Chương cuối đã có: {more ?? '—'}.
          </Txt>
          {Platform.OS === 'web' && book.sourceUrl ? (
            <>
              <Txt variant="callout">
                Mở chương {(more ?? 0) + 1} trên Safari, bấm dấu trang “Lấy truyện”, lưu tệp rồi nhập vào app — chương mới sẽ được nối tiếp vào truyện này.
              </Txt>
              <Button
                title={`Mở chương ${(more ?? 0) + 1} trên Safari`}
                icon="open-outline"
                onPress={async () => {
                  const n = (more ?? 0) + 1;
                  const known = await getNextLink(book.id);
                  Linking.openURL(known && known.n === n ? known.url : book.sourceUrl!.replace('{n}', String(n))).catch(() => undefined);
                }}
              />
              <Txt variant="caption">Hoặc thử tải trực tiếp (qua proxy, có thể không chạy):</Txt>
            </>
          ) : (
            <Txt variant="callout" color={c.textSecondary}>
              App tải tiếp từ chương {(more ?? 0) + 1} và tự dừng khi hết chương.
            </Txt>
          )}
          {[20, 50, 100, 300].map((n) => (
            <Button
              key={n}
              kind="secondary"
              title={`Tải ${n} chương (đến chương ${(more ?? 0) + n})`}
              onPress={() =>
                run('more', async () => {
                  setMore(null);
                  await downloadMore(book.id, n);
                  router.push('/processing');
                })
              }
            />
          ))}
        </View>
      </Sheet>

      <Sheet visible={!!append} onClose={() => setAppend(null)} title="Nhập thêm chương" height="80%">
        {append ? (
          <ScrollView contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.md }}>
            <Card style={{ gap: 4 }}>
              <Txt variant="headline" numberOfLines={2}>{append.file.fileName}</Txt>
              <Txt variant="caption">
                {append.file.chapters.length} chương trong tệp: {append.file.chapters[0]?.title} → {append.file.chapters[append.file.chapters.length - 1]?.title}
              </Txt>
            </Card>
            <View style={styles.appendStats}>
              <AppendStat n={append.plan.fresh.length} label="chương mới" />
              <AppendStat n={append.plan.duplicates.length} label="đã có" />
              <AppendStat n={append.existingCount} label="đang có" />
            </View>
            {append.plan.fresh.length ? (
              <Txt variant="callout">
                {append.plan.placement === 'number'
                  ? `Chương mới được xếp theo số chương (${append.plan.fresh[0].title} → ${append.plan.fresh[append.plan.fresh.length - 1].title}).`
                  : `Chương mới được thêm sau chương cuối${append.lastExisting ? ` (“${append.lastExisting}”)` : ''}.`}
              </Txt>
            ) : (
              <Txt variant="callout">Mọi chương trong tệp đều đã có trong truyện.</Txt>
            )}
            {append.plan.gaps.length ? (
              <Txt variant="caption" color={c.warning}>
                Còn thiếu chương {formatRanges(append.plan.gaps.slice(0, 60))}
                {append.plan.gaps.length > 60 ? '…' : ''}.
              </Txt>
            ) : null}
            {append.plan.duplicates.length ? (
              <>
                <Txt variant="label">Chương đã có trong truyện</Txt>
                <Segmented
                  options={[
                    { value: 'skip', label: 'Giữ bản cũ' },
                    { value: 'replace', label: 'Thay bằng bản mới' },
                  ]}
                  value={dupMode}
                  onChange={setDupMode}
                />
                <Txt variant="caption">
                  {append.plan.duplicates.slice(0, 8).map((d) => d.existing.title).join(' · ')}
                  {append.plan.duplicates.length > 8 ? ` … và ${append.plan.duplicates.length - 8} chương khác` : ''}
                </Txt>
              </>
            ) : null}
            <Button
              title={
                append.plan.fresh.length || (dupMode === 'replace' && append.plan.duplicates.length)
                  ? `Thêm ${append.plan.fresh.length} chương${dupMode === 'replace' && append.plan.duplicates.length ? `, thay ${append.plan.duplicates.length}` : ''}`
                  : 'Không có gì để thêm'
              }
              icon="checkmark"
              loading={busy === 'append'}
              disabled={!append.plan.fresh.length && !(dupMode === 'replace' && append.plan.duplicates.length)}
              onPress={confirmAppend}
            />
            <Txt variant="caption">Vị trí đang đọc, dấu trang và các chương cũ được giữ nguyên.</Txt>
          </ScrollView>
        ) : null}
      </Sheet>

      <Sheet visible={editing} onClose={() => setEditing(false)} title="Sửa thông tin sách">
        <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
          <Txt variant="caption">Tên truyện</Txt>
          <TextInput value={title} onChangeText={setTitle} style={[styles.input, { backgroundColor: c.surfaceAlt, color: c.text }]} placeholder="Tên truyện" placeholderTextColor={c.textTertiary} />
          <Txt variant="caption">Tác giả</Txt>
          <TextInput value={author} onChangeText={setAuthor} style={[styles.input, { backgroundColor: c.surfaceAlt, color: c.text }]} placeholder="Tác giả (không bắt buộc)" placeholderTextColor={c.textTertiary} />
          <Button title="Lưu" onPress={saveInfo} loading={busy === 'info'} />
        </View>
      </Sheet>
    </>
  );
}

function AppendStat({ n, label }: { n: number; label: string }) {
  const c = useAppColors();
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Txt variant="title" style={{ fontVariant: ['tabular-nums'] }}>{n}</Txt>
      <Txt variant="caption" color={c.textSecondary}>{label}</Txt>
    </View>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.info}>
      <Txt variant="caption" style={{ width: 110 }}>
        {label}
      </Txt>
      <Txt variant="callout" style={{ flex: 1 }} selectable>
        {value}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  appendStats: { flexDirection: 'row' },
  hero: { flexDirection: 'row', gap: space.lg, alignItems: 'flex-start' },
  info: { flexDirection: 'row', alignItems: 'flex-start' },
  input: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 12, fontSize: 16 },
});
