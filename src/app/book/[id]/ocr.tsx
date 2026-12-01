import React, { useCallback, useState } from 'react';
import { FlatList, StyleSheet, Switch, TextInput, View } from 'react-native';
import { Alert } from '@/ui/alert';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BooksRepo, RawPagesRepo } from '@/storage/repositories';
import type { Book } from '@/storage/models';
import { useJobs, useLibrary } from '@/stores';
import { commitOcr, OCR_MIN_CONFIDENCE, runOcr } from '@/services/processing';
import { Badge, Button, Card, ProgressBar, Segmented, Txt } from '@/ui/components';
import { radius, space, useAppColors } from '@/ui/theme';

type Lang = 'vie+eng' | 'vie' | 'eng';
interface ReviewPage {
  page: number;
  text: string;
  confidence: number;
  include: boolean;
}

export default function OcrScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useAppColors();
  const insets = useSafeAreaInsets();
  const status = useLibrary((s) => s.books.find((b) => b.id === id)?.status);
  const job = useJobs((s) => s.jobs[id]);
  const [book, setBook] = useState<Book | null>(null);
  const [emptyPages, setEmptyPages] = useState<number[]>([]);
  const [lang, setLang] = useState<Lang>('vie+eng');
  const [review, setReview] = useState<ReviewPage[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const b = await BooksRepo.get(id);
    setBook(b);
    setEmptyPages(await RawPagesRepo.emptyPages(id));
    if (b?.status === 'ocr_review') {
      const pages = await RawPagesRepo.ocrPages(id);
      setReview(pages.map((p) => ({ ...p, include: p.text.trim().length > 0 && p.confidence >= OCR_MIN_CONFIDENCE })));
    } else setReview(null);
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  React.useEffect(
    () =>
      useLibrary.subscribe((state, prev) => {
        if (state.books.find((b) => b.id === id)?.status !== prev.books.find((b) => b.id === id)?.status) void load();
      }),
    [id, load],
  );

  if (!book) return <View style={{ flex: 1, backgroundColor: c.bg }} />;

  const start = () => {
    void runOcr(id, { langs: lang.split('+') });
  };

  const save = async () => {
    if (!review) return;
    const dropped = review.filter((r) => !r.include).length;
    const go = async () => {
      setBusy(true);
      try {
        await commitOcr(id, review);
        router.replace({ pathname: '/reader/[id]', params: { id } });
      } catch (e) {
        Alert.alert('Chưa lưu được', e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    };
    if (dropped) {
      Alert.alert('Bỏ qua một số trang?', `${dropped} trang không được giữ lại (nhận dạng kém hoặc bạn đã tắt). Nội dung các trang này sẽ không có trong sách.`, [
        { text: 'Xem lại', style: 'cancel' },
        { text: 'Tiếp tục', onPress: go },
      ]);
    } else await go();
  };

  const running = status === 'ocr';

  if (review) {
    const avg = review.length ? review.reduce((n, r) => n + r.confidence, 0) / review.length : 0;
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <FlatList
          data={review}
          keyExtractor={(r) => String(r.page)}
          contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: 120 + insets.bottom }}
          initialNumToRender={4}
          ListHeaderComponent={
            <Card style={{ gap: space.sm }}>
              <Txt variant="headline">Kiểm tra kết quả OCR</Txt>
              <Txt variant="callout" color={c.textSecondary}>
                {review.length} trang · độ tin cậy trung bình {Math.round(avg)}%. Sửa chữ sai trực tiếp; tắt các trang nhận dạng hỏng để không đưa nội dung sai vào sách.
              </Txt>
              {avg < 50 ? (
                <Txt variant="caption" color={c.warning}>
                  Chất lượng nhận dạng thấp. Ảnh quét mờ, nghiêng hoặc sai ngôn ngữ có thể là nguyên nhân.
                </Txt>
              ) : null}
            </Card>
          }
          renderItem={({ item, index }) => {
            const tone = item.confidence >= 75 ? 'success' : item.confidence >= OCR_MIN_CONFIDENCE ? 'warning' : 'danger';
            const update = (patch: Partial<ReviewPage>) => setReview(review.map((r, i) => (i === index ? { ...r, ...patch } : r)));
            return (
              <Card style={{ gap: space.sm, opacity: item.include ? 1 : 0.6 }}>
                <View style={styles.pageHead}>
                  <Txt variant="headline" style={{ flex: 1 }}>
                    Trang {item.page}
                  </Txt>
                  <Badge text={`${Math.round(item.confidence)}%`} tone={tone} />
                  <Switch value={item.include} onValueChange={(v) => update({ include: v })} trackColor={{ true: c.accent }} />
                </View>
                {!item.text.trim() ? (
                  <Txt variant="caption" color={c.danger}>
                    Không nhận dạng được chữ nào trên trang này.
                  </Txt>
                ) : item.confidence < OCR_MIN_CONFIDENCE ? (
                  <Txt variant="caption" color={c.danger}>
                    Độ tin cậy quá thấp — trang bị loại theo mặc định để tránh tạo nội dung sai.
                  </Txt>
                ) : null}
                <TextInput
                  value={item.text}
                  onChangeText={(t) => update({ text: t })}
                  multiline
                  scrollEnabled={false}
                  style={[styles.editor, { backgroundColor: c.surfaceAlt, color: c.text }]}
                />
              </Card>
            );
          }}
        />
        <View style={[styles.footer, { paddingBottom: insets.bottom + space.md, backgroundColor: c.bg, borderTopColor: c.border }]}>
          <Button title="Lưu & tạo chương" icon="checkmark" onPress={save} loading={busy} />
          <Button title="Chạy lại OCR" kind="ghost" onPress={() => { setReview(null); start(); }} />
        </View>
      </View>
    );
  }

  const target = emptyPages.length || book.pageCount || 0;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, padding: space.lg, gap: space.lg }}>
      <Card style={{ gap: space.md }}>
        <Txt variant="title">Nhận dạng chữ (OCR)</Txt>
        <Txt variant="callout" color={c.textSecondary}>
          {target} trang không có lớp chữ sẽ được chuyển thành văn bản. Thứ tự trang được giữ nguyên, và bạn sẽ kiểm tra kết quả trước khi lưu.
        </Txt>
        <Txt variant="label">Ngôn ngữ</Txt>
        <Segmented<Lang>
          value={lang}
          onChange={setLang}
          options={[
            { value: 'vie+eng', label: 'Việt + Anh' },
            { value: 'vie', label: 'Tiếng Việt' },
            { value: 'eng', label: 'English' },
          ]}
        />
        <Txt variant="caption">
          Lần đầu dùng OCR cần Internet để tải bộ nhận dạng (Tesseract, khoảng 10–20 MB). Sau đó OCR chạy ngay trên máy. Mỗi trang mất vài giây.
        </Txt>
        {book.error ? (
          <Txt variant="caption" color={c.danger}>
            {book.error}
          </Txt>
        ) : null}
        {running ? (
          <View style={{ gap: space.sm }}>
            <ProgressBar value={job && job.total ? job.done / job.total : 0.05} />
            <Txt variant="caption">
              {job ? `${job.done}/${job.total} trang` : 'Đang chuẩn bị…'} {job?.message ? `· ${job.message}` : ''}
            </Txt>
          </View>
        ) : (
          <Button title="Bắt đầu OCR" icon="scan-outline" onPress={start} disabled={target === 0} />
        )}
        {job?.error && !running ? (
          <Txt variant="caption" color={c.danger}>
            {job.error}
          </Txt>
        ) : null}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  pageHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  editor: { borderRadius: radius.md, padding: space.md, fontSize: 15, lineHeight: 22, minHeight: 120, textAlignVertical: 'top' },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: space.lg, gap: space.xs, borderTopWidth: StyleSheet.hairlineWidth },
});
