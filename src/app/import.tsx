import React, { useState } from 'react';
import { FlatList, Platform, StyleSheet, View } from 'react-native';
import { Alert } from '@/ui/alert';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { importFiles, pickFiles, type ImportOutcome, type PickedFile } from '@/services/processing';
import { Badge, Button, Card, IconButton, Txt } from '@/ui/components';
import { formatBytes } from '@/ui/format';
import { space, useAppColors } from '@/ui/theme';
import { WebImportCard } from '@/ui/WebImportCard';
import { GrabberGuide } from '@/ui/GrabberGuide';

const FORMAT_ICON: Record<string, React.ComponentProps<typeof Ionicons>['name']> = {
  pdf: 'document-text-outline',
  epub: 'book-outline',
  txt: 'reader-outline',
  docx: 'document-outline',
  web: 'globe-outline',
};

export default function ImportScreen() {
  const c = useAppColors();
  const insets = useSafeAreaInsets();
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [busy, setBusy] = useState(false);

  const pick = async () => {
    try {
      const picked = await pickFiles();
      if (!picked.length) return;
      setFiles((prev) => {
        const seen = new Set(prev.map((f) => f.uri));
        return [...prev, ...picked.filter((f) => !seen.has(f.uri))];
      });
    } catch (e) {
      Alert.alert('Không mở được trình chọn tệp', e instanceof Error ? e.message : String(e));
    }
  };

  const start = async (allowDuplicates = false, list = files) => {
    setBusy(true);
    try {
      const res = await importFiles(list, { allowDuplicates });
      const problems: string[] = res.rejected.map((r) => `• ${r.file.name}: ${r.reason}`);
      if (res.duplicates.length) {
        setBusy(false);
        Alert.alert(
          'Sách đã có trong thư viện',
          res.duplicates.map((d) => `• ${d.file.name} (đã có: “${d.existing.title}”)`).join('\n') +
            '\n\nBạn muốn nhập thêm một bản nữa?',
          [
            { text: 'Bỏ qua', style: 'cancel', onPress: () => finish(res.imported.length, problems, res.packages) },
            {
              text: 'Vẫn nhập',
              onPress: async () => {
                const again = await importFiles(
                  res.duplicates.map((d) => d.file),
                  { allowDuplicates: true },
                );
                finish(res.imported.length + again.imported.length, problems, res.packages);
              },
            },
          ],
        );
        return;
      }
      finish(res.imported.length, problems, res.packages);
    } finally {
      setBusy(false);
    }
  };

  const finish = (count: number, problems: string[], packages: ImportOutcome['packages'] = []) => {
    if (problems.length) Alert.alert('Một số tệp không nhập được', problems.join('\n'));
    if (packages.length) {
      const range = (ns: number[]) => (ns.length > 6 ? `${ns.slice(0, 6).join(', ')}…` : ns.join(', '));
      const lines = packages.map((p) => {
        const parts = [
          p.added ? `${p.appended ? 'nối thêm' : 'thêm'} ${p.added} chương (${p.firstAdded}–${p.lastAdded})` : null,
          p.repaired.length ? `sửa ${p.repaired.length} chương bị lỗi (${range(p.repaired)})` : null,
          p.translated.length ? `thêm bản dịch mượt ✦ cho ${p.translated.length} chương (${p.translated[0]}–${p.translated[p.translated.length - 1]})` : null,
          p.skipped.length ? `bỏ qua ${p.skipped.length} chương không có nội dung (${range(p.skipped)}) — hãy lấy lại các chương này` : null,
        ].filter(Boolean);
        return `• ${p.title}: ${parts.length ? parts.join('; ') : 'các chương trong tệp đã có sẵn'}`;
      });
      Alert.alert('Đã nhập gói truyện', lines.join('\n'));
    }
    if (count > 0) router.replace('/processing');
    else if (packages.length) router.dismissTo('/');
  };

  const supported = files.filter((f) => f.format);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <FlatList
        data={files}
        keyExtractor={(f) => f.uri}
        contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: 140 + insets.bottom }}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={{ gap: space.md }}>
          {Platform.OS === 'web' ? <GrabberGuide /> : null}
          <WebImportCard />
          <Card style={{ gap: space.md, marginBottom: space.sm }}>
            <Txt variant="title">Thêm sách từ thiết bị</Txt>
            <Txt variant="callout" color={c.textSecondary}>
              Chọn một hoặc nhiều tệp từ Tệp (iOS) hoặc bộ nhớ máy (Android). Tệp được sao chép vào ứng dụng để đọc offline.
            </Txt>
            <View style={styles.formats}>
              <Badge text="PDF · ưu tiên" tone="accent" />
              <Badge text="EPUB" />
              <Badge text="TXT" />
              <Badge text="DOCX" />
              <Badge text=".novel.json" />
            </View>
            <Button title={files.length ? 'Chọn thêm tệp' : 'Chọn tệp'} icon="folder-open-outline" kind={files.length ? 'secondary' : 'primary'} onPress={pick} />
            <Txt variant="caption">Chỉ nhập ebook bạn sở hữu hoặc có quyền sử dụng.</Txt>
          </Card>
          </View>
        }
        renderItem={({ item }) => (
          <View style={[styles.file, { backgroundColor: c.surface, borderColor: c.border }]}>
            <Ionicons name={FORMAT_ICON[item.format ?? ''] ?? 'alert-circle-outline'} size={26} color={item.format ? c.accent : c.danger} />
            <View style={{ flex: 1 }}>
              <Txt variant="callout" numberOfLines={2}>
                {item.name}
              </Txt>
              <Txt variant="caption" color={item.format ? c.textSecondary : c.danger}>
                {item.format ? `${item.format.toUpperCase()} · ${formatBytes(item.size)}` : 'Định dạng chưa hỗ trợ'}
              </Txt>
            </View>
            <IconButton name="close" label="Bỏ tệp" onPress={() => setFiles(files.filter((f) => f.uri !== item.uri))} color={c.textSecondary} />
          </View>
        )}
      />
      {files.length ? (
        <View style={[styles.footer, { paddingBottom: insets.bottom + space.md, backgroundColor: c.bg, borderTopColor: c.border }]}>
          <Button
            title={`Nhập ${supported.length} tệp`}
            icon="download-outline"
            onPress={() => start(false, supported)}
            disabled={!supported.length}
            loading={busy}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  formats: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  file: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: space.lg, borderTopWidth: StyleSheet.hairlineWidth },
});
