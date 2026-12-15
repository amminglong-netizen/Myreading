/**
 * Quick dictionary edit on the reading screen: the reader selects a word or phrase, sees its
 * convert wording and the current conversion, types a better one and saves it to their own
 * dictionary (for this book or for every book). Optionally re-renders the chapter at once.
 */
import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Button, Segmented, Sheet } from '../ui/components';
import { radius, space } from '../ui/theme';
import { quickSave } from '../services/dictionary';
import type { Category } from '../core/dict/types';
import type { ReaderTheme } from './settings';

export interface QuickEditData {
  /** Phrase as written in the convert (what the dictionary matches). */
  source: string;
  /** What the reader sees now. */
  shown: string;
}

const KINDS: { value: Category; label: string }[] = [
  { value: 'vietphrase', label: 'Từ thường' },
  { value: 'name', label: 'Tên riêng' },
  { value: 'term', label: 'Thuật ngữ' },
];

export function QuickEditSheet({
  data,
  bookId,
  theme,
  onClose,
  onSaved,
  onOpenDictionary,
}: {
  data: QuickEditData | null;
  bookId: string;
  theme: ReaderTheme;
  onClose: () => void;
  /** Called before the save is written, with whether to re-render the chapter now. */
  onSaved: (applyNow: boolean, message: string) => void;
  onOpenDictionary: () => void;
}) {
  const [source, setSource] = useState('');
  const [target, setTarget] = useState('');
  const [scope, setScope] = useState<'book' | 'all'>('book');
  const [kind, setKind] = useState<Category>('vietphrase');
  const [applyNow, setApplyNow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Keep the last phrase on screen while the sheet slides away.
  const [last, setLast] = useState<QuickEditData | null>(null);

  useEffect(() => {
    if (!data) return;
    setLast(data);
    setSource(data.source);
    setTarget(data.shown !== data.source ? data.shown : '');
    setError(null);
    // A capitalised phrase is most likely a name: default to "name, this book".
    const looksLikeName = /^[A-ZÀ-Ỹ]/.test(data.source) && data.source.split(/\s+/).every((w) => /^[A-ZÀ-Ỹ]/.test(w));
    setKind(looksLikeName ? 'name' : 'vietphrase');
    setScope(looksLikeName ? 'book' : 'all');
  }, [data]);

  const surface = theme.id === 'dark' || theme.id === 'amoled' ? '#2B2C30' : 'rgba(0,0,0,0.06)';
  const input = [styles.input, { backgroundColor: surface, color: theme.chromeText }];
  const muted = { color: theme.muted, fontSize: 13, lineHeight: 18 };
  const label = [muted, { fontWeight: '700' as const }];
  const segColors = { text: theme.muted, surface, active: theme.accent, activeText: '#fff' };

  const save = async (keep = false) => {
    const src = source.trim();
    const tgt = keep ? '' : target.trim();
    if (!src) return setError('Nhập từ gốc trong bản convert.');
    if (!keep && !tgt) return setError('Nhập cách viết bạn muốn đọc, hoặc bấm “Giữ nguyên”.');
    setBusy(true);
    try {
      const msg = keep ? `Đã giữ nguyên “${src}”` : `Đã lưu: ${src} → ${tgt}`;
      onSaved(applyNow, msg);
      await quickSave({ source: src, target: tgt, category: kind, bookId: scope === 'book' ? bookId : null });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={!!data} onClose={onClose} title="Sửa từ" background={theme.chrome} textColor={theme.chromeText}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text style={label}>TRONG BẢN CONVERT</Text>
        <TextInput value={source} onChangeText={setSource} autoCapitalize="none" autoCorrect={false} style={input} accessibilityLabel="Từ gốc trong bản convert" />
        {last && last.shown !== last.source ? (
          <Text style={muted}>
            Đang hiển thị: <Text style={{ color: theme.chromeText }}>{last.shown}</Text>
          </Text>
        ) : (
          <Text style={muted}>Từ này chưa có trong từ điển.</Text>
        )}

        <Text style={label}>ĐỔI THÀNH</Text>
        <TextInput
          value={target}
          onChangeText={setTarget}
          autoFocus
          autoCapitalize="none"
          placeholder="Cách viết muốn đọc"
          placeholderTextColor={theme.muted}
          style={input}
          returnKeyType="done"
          onSubmitEditing={() => save()}
          accessibilityLabel="Cách viết muốn đọc"
        />

        <Segmented options={KINDS} value={kind} onChange={setKind} colors={segColors} />
        <Segmented
          options={[
            { value: 'book', label: 'Chỉ truyện này' },
            { value: 'all', label: 'Mọi truyện' },
          ]}
          value={scope}
          onChange={setScope}
          colors={segColors}
        />
        <View style={styles.row}>
          <Text style={{ color: theme.chromeText, fontSize: 15, flex: 1 }}>Đọc lại chương này ngay</Text>
          <Switch value={applyNow} onValueChange={setApplyNow} trackColor={{ true: theme.accent }} />
        </View>
        {error ? <Text style={{ color: '#D9534F', fontSize: 14 }}>{error}</Text> : null}
        <Button title="Lưu vào từ điển" icon="checkmark" onPress={() => save()} loading={busy} />
        <View style={styles.row}>
          <Button compact kind="ghost" title="Giữ nguyên từ gốc" onPress={() => save(true)} disabled={busy} />
          <Button compact kind="ghost" title="Mở từ điển" onPress={onOpenDictionary} />
        </View>
        <Text style={muted}>Áp dụng cho mọi chương sau. Sửa hoặc xoá trong Từ điển (Cài đặt → Từ điển Thuần Việt).</Text>
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.md },
  input: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 11, fontSize: 16 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
});
