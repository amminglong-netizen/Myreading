/**
 * Dictionary management: search, filter, add / edit / delete / switch off entries, preferred and
 * alternative translations, categories, tags, context rules, import (JSON/CSV/TSV/TXT with a
 * preview), export, backup and restore. Everything is stored on the device.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { Badge, Button, Segmented, Sheet, Txt } from '@/ui/components';
import { radius, space, useAppColors } from '@/ui/theme';
import { Alert } from '@/ui/alert';
import { saveTextFile } from '@/ui/saveText';
import { readPickedText } from '@/storage/files';
import { BooksRepo } from '@/storage/repositories';
import { CATEGORIES, GENRES, type Category, type EntryContext } from '@/core/dict/types';
import type { DictFormat } from '@/core/dict/format';
import {
  applyImport,
  backupDict,
  BUILTIN_INFO,
  deleteEntry,
  deletePack,
  exportDict,
  isBackup,
  listEntries,
  preferTranslation,
  previewImport,
  restoreDict,
  saveEntry,
  setEntryEnabled,
  setPackEnabled,
  useDictVersion,
  type ConflictChoice,
  type ImportPreview,
  type ListedEntry,
  type PackMeta,
} from '@/services/dictionary';

type Filter = 'all' | 'hanviet' | 'vietphrase' | 'thuanviet' | 'user' | 'names' | 'context';
const FILTERS: { id: Filter; label: string; test: (e: ListedEntry) => boolean }[] = [
  { id: 'all', label: 'Tất cả', test: () => true },
  { id: 'hanviet', label: 'Hán Việt', test: (e) => e.category === 'hanviet' },
  { id: 'vietphrase', label: 'Vietphrase', test: (e) => e.category === 'vietphrase' || e.category === 'grammar' },
  { id: 'thuanviet', label: 'Thuần Việt', test: (e) => e.category === 'expression' || e.category === 'idiom' },
  { id: 'user', label: 'Của tôi', test: (e) => e.layer === 'user' },
  { id: 'names', label: 'Tên & thuật ngữ', test: (e) => e.category === 'name' || e.category === 'term' || e.category === 'pronoun' },
  { id: 'context', label: 'Theo ngữ cảnh', test: (e) => e.category === 'context' || hasRules(e.context) },
];

const hasRules = (c?: EntryContext) => !!c && Object.entries(c).some(([k, v]) => k !== 'books' && v?.length);
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const catLabel = (c: Category) => CATEGORIES.find((x) => x.id === c)?.label ?? c;
const PICK_TYPES = ['application/json', 'text/plain', 'text/csv', 'text/tab-separated-values', 'text/comma-separated-values', '*/*'];

export default function DictionaryScreen() {
  const c = useAppColors();
  const params = useLocalSearchParams<{ book?: string }>();
  const bookId = typeof params.book === 'string' ? params.book : null;
  const version = useDictVersion((s) => s.version);
  const [data, setData] = useState<{ entries: ListedEntry[]; packs: PackMeta[]; builtinCount: number } | null>(null);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [showOff, setShowOff] = useState(false);
  const [editing, setEditing] = useState<{ entry: ListedEntry | null } | null>(null);
  const [importing, setImporting] = useState<ImportPreview | null>(null);
  const [exporting, setExporting] = useState(false);
  const [bookTitle, setBookTitle] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    listEntries().then((d) => alive && setData(d));
    return () => {
      alive = false;
    };
  }, [version]);
  useEffect(() => {
    if (bookId) BooksRepo.get(bookId).then((b) => setBookTitle(b?.title ?? null)).catch(() => undefined);
  }, [bookId]);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 150);
    return () => clearTimeout(t);
  }, [query]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  // Precomputed search keys: matches with or without Vietnamese accents, on either side.
  const indexed = useMemo(
    () => (data?.entries ?? []).map((e) => ({ e, key: `${e.source}\n${e.target}\n${(e.alts ?? []).join('\n')}`.toLowerCase(), folded: fold(`${e.source}\n${e.target}\n${(e.alts ?? []).join('\n')}`) })),
    [data],
  );
  const shown = useMemo(() => {
    const f = FILTERS.find((x) => x.id === filter)!;
    const q = debounced.trim().toLowerCase();
    const fq = fold(q);
    const hasAccents = q !== fq;
    const out = indexed.filter(({ e, key, folded }) => (showOff || !e.disabled) && f.test(e) && (!q || (hasAccents ? key.includes(q) : folded.includes(fq))));
    // Exact and prefix matches first, then by source.
    if (q) {
      const rank = (e: ListedEntry) => (e.source.toLowerCase() === q ? 0 : e.source.toLowerCase().startsWith(q) ? 1 : 2);
      out.sort((a, b) => rank(a.e) - rank(b.e) || a.e.source.localeCompare(b.e.source, 'vi'));
    }
    return out.map((x) => x.e);
  }, [indexed, filter, debounced, showOff]);

  const stats = useMemo(() => {
    const all = data?.entries ?? [];
    return { total: all.length, on: all.filter((e) => !e.disabled).length, user: all.filter((e) => e.layer === 'user').length, imported: all.filter((e) => e.layer === 'import').length };
  }, [data]);

  const pickImport = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: PICK_TYPES, multiple: true, copyToCacheDirectory: true });
      if (res.canceled) return;
      const files = await Promise.all(res.assets.map(async (a) => ({ name: a.name, text: await readPickedText(a.uri) })));
      const backup = files.find((f) => isBackup(f.text));
      if (backup) {
        Alert.alert('Khôi phục từ điển?', `“${backup.name}” là bản sao lưu. Khôi phục sẽ thay toàn bộ từ điển của bạn và các gói đã nhập (từ điển có sẵn giữ nguyên).`, [
          { text: 'Huỷ', style: 'cancel' },
          {
            text: 'Khôi phục',
            style: 'destructive',
            onPress: () =>
              restoreDict(backup.text)
                .then((r) => setNotice(`Đã khôi phục ${r.entries.toLocaleString('vi-VN')} mục trong ${r.packs} gói.`))
                .catch((e) => Alert.alert('Không khôi phục được', e instanceof Error ? e.message : String(e))),
          },
        ]);
        return;
      }
      setImporting(await previewImport(files));
    } catch (e) {
      Alert.alert('Không đọc được tệp', e instanceof Error ? e.message : String(e));
    }
  };

  const renderItem = useCallback(
    ({ item }: { item: ListedEntry }) => (
      <Pressable onPress={() => setEditing({ entry: item })} style={({ pressed }) => [styles.item, { borderBottomColor: c.border, opacity: item.disabled ? 0.45 : 1 }, pressed && { backgroundColor: c.surfaceAlt }]} accessibilityRole="button" accessibilityLabel={`${item.source}, ${item.target || 'giữ nguyên'}`}>
        <View style={styles.pair}>
          <Text style={[styles.src, { color: c.textSecondary }]} numberOfLines={2}>
            {item.source}
          </Text>
          <Ionicons name="arrow-forward" size={14} color={c.textTertiary} style={{ marginTop: 3 }} />
          <Text style={[styles.tgt, { color: c.text }]} numberOfLines={2}>
            {item.target || <Text style={{ color: c.textTertiary, fontStyle: 'italic' }}>giữ nguyên</Text>}
            {item.alts?.length ? <Text style={{ color: c.textTertiary }}>{`  / ${item.alts.join(' / ')}`}</Text> : null}
          </Text>
        </View>
        <View style={styles.badges}>
          <Badge text={catLabel(item.category)} />
          {item.layer === 'user' ? <Badge text="Của tôi" tone="accent" /> : item.layer === 'import' ? <Badge text={item.packName} tone="warning" /> : null}
          {hasRules(item.context) ? <Badge text="Ngữ cảnh" tone="success" /> : null}
          {item.context?.books?.length ? <Badge text="Riêng 1 truyện" /> : null}
          {item.preferred ? <Badge text="Ưu tiên" tone="accent" /> : null}
          {item.disabled ? <Badge text="Đã tắt" tone="danger" /> : null}
        </View>
      </Pressable>
    ),
    [c],
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: 'Từ điển Thuần Việt' }} />
      <FlatList
        data={shown}
        keyExtractor={(e) => `${e.pack}:${e.id}`}
        renderItem={renderItem}
        initialNumToRender={30}
        windowSize={11}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={[styles.statsCard, { backgroundColor: c.surface, borderColor: c.border }]}>
              <View style={styles.statsRow}>
                <Stat n={stats.on} label="đang dùng" />
                <Stat n={stats.user} label="của bạn" />
                <Stat n={stats.imported} label="đã nhập" />
                <Stat n={data?.builtinCount ?? 0} label="có sẵn" />
              </View>
              <View style={styles.offline}>
                <Ionicons name="cloud-offline-outline" size={16} color={c.success} />
                <Txt variant="caption" color={c.success}>
                  Hoạt động hoàn toàn không cần mạng · lưu trên máy
                </Txt>
              </View>
            </View>
            {notice ? (
              <View style={[styles.notice, { backgroundColor: c.accentSoft }]}>
                <Text style={{ color: c.text, flex: 1 }}>{notice}</Text>
              </View>
            ) : null}
            <View style={[styles.search, { backgroundColor: c.surface, borderColor: c.border }]}>
              <Ionicons name="search" size={18} color={c.textTertiary} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Tìm từ gốc hoặc nghĩa (gõ có dấu hoặc không)"
                placeholderTextColor={c.textTertiary}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.searchInput, { color: c.text }]}
                accessibilityLabel="Tìm trong từ điển"
              />
              {query ? <Ionicons name="close-circle" size={18} color={c.textTertiary} onPress={() => setQuery('')} /> : null}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
              {FILTERS.map((f) => {
                const on = filter === f.id;
                return (
                  <Pressable key={f.id} onPress={() => setFilter(f.id)} accessibilityRole="button" accessibilityState={{ selected: on }} style={[styles.chip, { backgroundColor: on ? c.accent : c.surface, borderColor: on ? c.accent : c.border }]}>
                    <Text style={{ color: on ? c.accentText : c.text, fontSize: 14 }}>{f.label}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <View style={styles.actions}>
              <Button compact title="Thêm" icon="add" onPress={() => setEditing({ entry: null })} />
              <Button compact kind="secondary" title="Nhập tệp" icon="download-outline" onPress={pickImport} />
              <Button compact kind="secondary" title="Xuất / sao lưu" icon="share-outline" onPress={() => setExporting(true)} />
            </View>
            <View style={styles.listHead}>
              <Txt variant="caption">{data ? `${shown.length.toLocaleString('vi-VN')} mục` : 'Đang tải…'}</Txt>
              <View style={styles.offToggle}>
                <Txt variant="caption">Hiện mục đã tắt</Txt>
                <Switch value={showOff} onValueChange={setShowOff} trackColor={{ true: c.accent }} />
              </View>
            </View>
          </View>
        }
        ListEmptyComponent={data ? <Txt variant="callout" color={c.textSecondary} style={{ textAlign: 'center', padding: space.xl }}>{query ? `Không có “${query}”. Bấm “Thêm” để thêm từ này.` : 'Chưa có mục nào ở mục này.'}</Txt> : undefined}
      />

      <EntryEditor
        target={editing}
        bookId={bookId}
        bookTitle={bookTitle}
        initialSource={query}
        onClose={() => setEditing(null)}
        onDone={(msg) => {
          setEditing(null);
          setNotice(msg);
        }}
      />
      <ImportSheet preview={importing} onClose={() => setImporting(null)} onDone={(msg) => { setImporting(null); setNotice(msg); }} />
      <ExportSheet visible={exporting} packs={data?.packs ?? []} onClose={() => setExporting(false)} onNotice={setNotice} />
    </View>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  const c = useAppColors();
  return (
    <View style={{ alignItems: 'center', flex: 1 }}>
      <Text style={{ color: c.text, fontSize: 20, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{n.toLocaleString('vi-VN')}</Text>
      <Txt variant="caption">{label}</Txt>
    </View>
  );
}

// ---------- editor ----------

const lines = (s: string) => s.split(/\n|,/).map((x) => x.trim()).filter(Boolean);
const join = (l?: string[]) => (l ?? []).join(', ');

function EntryEditor({
  target,
  bookId,
  bookTitle,
  initialSource,
  onClose,
  onDone,
}: {
  target: { entry: ListedEntry | null } | null;
  bookId: string | null;
  bookTitle: string | null;
  initialSource: string;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const c = useAppColors();
  const entry = target?.entry ?? null;
  const blank = () => ({
    source: entry?.source ?? initialSource.trim(),
    target: entry?.target ?? '',
    alts: (entry?.alts ?? []).join('\n'),
    category: entry?.category ?? ('vietphrase' as Category),
    tags: join(entry?.tags),
    priority: String(entry?.priority ?? 0),
    enabled: entry ? !entry.disabled : true,
    preferred: !!entry?.preferred,
    genres: entry?.context?.genres ?? [],
    before: join(entry?.context?.before),
    after: join(entry?.context?.after),
    notBefore: join(entry?.context?.notBefore),
    notAfter: join(entry?.context?.notAfter),
    sentence: join(entry?.context?.sentence),
    notSentence: join(entry?.context?.notSentence),
    books: entry?.context?.books ?? [],
  });
  const [f, setF] = useState(blank);
  const initial = useRef(JSON.stringify(f));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);

  useEffect(() => {
    if (!target) return;
    const b = blank();
    setF(b);
    initial.current = JSON.stringify(b);
    setError(null);
    setShowRules(hasRules(target.entry?.context));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const dirty = JSON.stringify(f) !== initial.current;
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const close = () => {
    if (!dirty) return onClose();
    Alert.alert('Bỏ thay đổi?', 'Mục này có thay đổi chưa lưu.', [
      { text: 'Tiếp tục sửa', style: 'cancel' },
      { text: 'Bỏ', style: 'destructive', onPress: onClose },
    ]);
  };

  const save = async () => {
    if (!f.source.trim()) return setError('Nhập từ gốc (chữ trong bản convert).');
    setBusy(true);
    try {
      const context: EntryContext = {
        genres: f.genres, before: lines(f.before), after: lines(f.after), notBefore: lines(f.notBefore), notAfter: lines(f.notAfter),
        sentence: lines(f.sentence), notSentence: lines(f.notSentence), books: f.books,
      };
      const saved = await saveEntry(
        {
          source: f.source, target: f.target, alts: lines(f.alts.replace(/,/g, '\n')), category: f.category, tags: lines(f.tags),
          priority: parseInt(f.priority, 10) || 0, preferred: f.preferred, context, enabled: f.enabled ? undefined : false,
        },
        entry ?? undefined,
      );
      onDone(entry?.layer === 'builtin' ? `Đã lưu bản của bạn cho “${saved.source}” (thay mục có sẵn).` : `Đã lưu “${saved.source}”.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    if (!entry) return;
    const builtin = entry.layer === 'builtin';
    Alert.alert(builtin ? 'Tắt mục có sẵn?' : 'Xoá mục này?', builtin ? 'Mục có sẵn không xoá được; nó sẽ được tắt (bật lại bất cứ lúc nào).' : `Xoá “${entry.source} → ${entry.target}”. Không hoàn tác được.`, [
      { text: 'Huỷ', style: 'cancel' },
      { text: builtin ? 'Tắt' : 'Xoá', style: 'destructive', onPress: () => deleteEntry(entry).then(() => onDone(builtin ? `Đã tắt “${entry.source}”.` : `Đã xoá “${entry.source}”.`)) },
    ]);
  };

  const field = [styles.field, { backgroundColor: c.surfaceAlt, color: c.text }];
  const lbl = { marginTop: 4 };
  const origin = !entry ? 'Mục mới — lưu vào từ điển của bạn' : entry.layer === 'builtin' ? `Có sẵn (${BUILTIN_INFO.license}) — sửa sẽ tạo bản của bạn` : entry.layer === 'user' ? 'Từ điển của bạn' : `Nhập từ: ${entry.packName}`;

  return (
    <Sheet visible={!!target} onClose={close} title={entry ? 'Sửa mục' : 'Thêm mục'} height="92%">
      <ScrollView contentContainerStyle={styles.editor} keyboardShouldPersistTaps="handled">
        <Txt variant="caption">Nguồn: {origin}</Txt>
        <Txt variant="label" style={lbl}>Từ gốc (trong bản convert)</Txt>
        <TextInput value={f.source} onChangeText={(v) => set('source', v)} autoCapitalize="none" autoCorrect={false} style={field} placeholder="ví dụ: thực lực" placeholderTextColor={c.textTertiary} accessibilityLabel="Từ gốc" />
        <Txt variant="label" style={lbl}>Nghĩa dùng khi đọc</Txt>
        <TextInput value={f.target} onChangeText={(v) => set('target', v)} autoCapitalize="none" style={field} placeholder="để trống = giữ nguyên từ gốc" placeholderTextColor={c.textTertiary} accessibilityLabel="Nghĩa" />
        <Txt variant="label" style={lbl}>Nghĩa khác (mỗi dòng một nghĩa)</Txt>
        <TextInput value={f.alts} onChangeText={(v) => set('alts', v)} multiline autoCapitalize="none" style={[field, { minHeight: 60, textAlignVertical: 'top' }]} accessibilityLabel="Nghĩa khác" />
        {entry && lines(f.alts.replace(/,/g, '\n')).length ? (
          <View style={styles.wrap}>
            <Txt variant="caption">Chạm để dùng làm nghĩa chính:</Txt>
            {lines(f.alts.replace(/,/g, '\n')).map((a) => (
              <Pressable key={a} onPress={() => { preferTranslation(entry, a).then(() => onDone(`“${entry.source}” giờ đọc là “${a}”.`)); }} style={[styles.altChip, { borderColor: c.accent }]}>
                <Text style={{ color: c.accent }}>{a}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        <Txt variant="label" style={lbl}>Loại</Txt>
        <View style={styles.wrap}>
          {CATEGORIES.map((k) => {
            const on = f.category === k.id;
            return (
              <Pressable key={k.id} onPress={() => set('category', k.id)} style={[styles.chip, { backgroundColor: on ? c.accent : c.surfaceAlt, borderColor: on ? c.accent : c.border }]}>
                <Text style={{ color: on ? c.accentText : c.text, fontSize: 14 }}>{k.label}</Text>
              </Pressable>
            );
          })}
        </View>
        <Txt variant="label" style={lbl}>Thẻ (cách nhau bằng dấu phẩy)</Txt>
        <TextInput value={f.tags} onChangeText={(v) => set('tags', v)} autoCapitalize="none" style={field} accessibilityLabel="Thẻ" />

        <View style={styles.switchRow}>
          <Txt style={{ flex: 1 }}>Bật</Txt>
          <Switch value={f.enabled} onValueChange={(v) => set('enabled', v)} trackColor={{ true: c.accent }} />
        </View>
        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Txt>Nghĩa ưu tiên</Txt>
            <Txt variant="caption">Thắng các mục khác cùng từ gốc.</Txt>
          </View>
          <Switch value={f.preferred} onValueChange={(v) => set('preferred', v)} trackColor={{ true: c.accent }} />
        </View>
        <View style={styles.switchRow}>
          <Txt style={{ flex: 1 }}>Độ ưu tiên</Txt>
          <TextInput value={f.priority} onChangeText={(v) => set('priority', v.replace(/[^\d-]/g, ''))} keyboardType="numbers-and-punctuation" style={[field, { width: 80, textAlign: 'center' }]} accessibilityLabel="Độ ưu tiên" />
        </View>
        {bookId || f.books.length ? (
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Txt>Chỉ dùng cho truyện {bookTitle ? `“${bookTitle}”` : 'đang đọc'}</Txt>
              {f.books.length && !f.books.includes(bookId ?? '') ? <Txt variant="caption">Đang giới hạn cho {f.books.length} truyện khác.</Txt> : null}
            </View>
            <Switch
              value={!!bookId && f.books.includes(bookId)}
              disabled={!bookId}
              onValueChange={(v) => {
                if (bookId) set('books', v ? [...new Set([...f.books, bookId])] : f.books.filter((b) => b !== bookId));
              }}
              trackColor={{ true: c.accent }}
            />
          </View>
        ) : null}

        <Pressable onPress={() => setShowRules((v) => !v)} style={styles.switchRow} accessibilityRole="button">
          <Txt variant="headline" style={{ flex: 1 }}>Quy tắc ngữ cảnh</Txt>
          <Ionicons name={showRules ? 'chevron-up' : 'chevron-down'} size={18} color={c.textSecondary} />
        </Pressable>
        {showRules ? (
          <View style={{ gap: space.sm }}>
            <Txt variant="caption">Mục chỉ được dùng khi mọi điều kiện đúng. Nhiều từ cách nhau bằng dấu phẩy.</Txt>
            <Txt variant="label">Thể loại truyện</Txt>
            <View style={styles.wrap}>
              {GENRES.map((g) => {
                const on = f.genres.includes(g.id);
                return (
                  <Pressable key={g.id} onPress={() => set('genres', on ? f.genres.filter((x) => x !== g.id) : [...f.genres, g.id])} style={[styles.chip, { backgroundColor: on ? c.accent : c.surfaceAlt, borderColor: on ? c.accent : c.border }]}>
                    <Text style={{ color: on ? c.accentText : c.text, fontSize: 13 }}>{g.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            {(
              [
                ['before', 'Ngay trước là một trong'],
                ['after', 'Ngay sau là một trong'],
                ['notBefore', 'Không dùng khi ngay trước là'],
                ['notAfter', 'Không dùng khi ngay sau là'],
                ['sentence', 'Câu có chứa'],
                ['notSentence', 'Câu không chứa'],
              ] as const
            ).map(([k, label]) => (
              <View key={k} style={{ gap: 4 }}>
                <Txt variant="label">{label}</Txt>
                <TextInput value={f[k]} onChangeText={(v) => set(k, v)} autoCapitalize="none" style={field} accessibilityLabel={label} />
              </View>
            ))}
          </View>
        ) : null}

        {error ? <Text style={{ color: c.danger }}>{error}</Text> : null}
        <Button title={dirty || !entry ? 'Lưu' : 'Đã lưu'} icon="checkmark" onPress={save} loading={busy} disabled={!dirty && !!entry} />
        {entry ? (
          <View style={styles.actions}>
            {entry.layer !== 'builtin' ? <Button compact kind="ghost" title={entry.disabled ? 'Bật lại' : 'Tắt'} onPress={() => setEntryEnabled(entry, entry.disabled).then(() => onDone(entry.disabled ? 'Đã bật lại.' : 'Đã tắt.'))} /> : entry.disabled ? <Button compact kind="ghost" title="Bật lại" onPress={() => setEntryEnabled(entry, true).then(() => onDone('Đã bật lại.'))} /> : null}
            <Button compact kind="danger" title={entry.layer === 'builtin' ? 'Tắt mục có sẵn' : 'Xoá'} onPress={remove} />
          </View>
        ) : null}
        <Txt variant="caption">Ký hiệu: “*” là một từ bất kỳ, “{'{số}'}” là một con số; dùng $1, $2 trong nghĩa. Ví dụ: “một bên * một bên” → “vừa $1 vừa”.</Txt>
      </ScrollView>
    </Sheet>
  );
}

// ---------- import ----------

function ImportSheet({ preview, onClose, onDone }: { preview: ImportPreview | null; onClose: () => void; onDone: (msg: string) => void }) {
  const c = useAppColors();
  const [into, setInto] = useState<'pack' | 'user'>('pack');
  const [choice, setChoice] = useState<ConflictChoice>('keep');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!preview) return;
    setName(preview.files.find((f) => f.meta?.name)?.meta?.name ?? preview.files.map((f) => f.name.replace(/\.[^.]+$/, '')).join(' + '));
    setInto('pack');
    setChoice('keep');
  }, [preview]);
  if (!preview) return null;
  const p = preview.plan;
  const invalid = preview.files.reduce((n, f) => n + f.invalid, 0);
  const usable = p.fresh.length + (choice === 'keep' ? 0 : p.conflicts.length);
  const apply = async () => {
    setBusy(true);
    try {
      const r = await applyImport(preview, { into, name, conflicts: choice });
      onDone(`Đã nhập ${r.added.toLocaleString('vi-VN')} mục${p.duplicates ? `, bỏ qua ${p.duplicates.toLocaleString('vi-VN')} mục trùng` : ''}${p.conflicts.length ? `, ${p.conflicts.length.toLocaleString('vi-VN')} mục khác nghĩa: ${choice === 'keep' ? 'giữ bản cũ' : choice === 'replace' ? 'dùng bản nhập' : 'thêm làm nghĩa phụ'}` : ''}.`);
    } catch (e) {
      Alert.alert('Không nhập được', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible onClose={onClose} title="Xem trước khi nhập" height="88%">
      <ScrollView contentContainerStyle={styles.editor}>
        {preview.files.map((f) => (
          <View key={f.name} style={[styles.fileCard, { backgroundColor: c.surfaceAlt }]}>
            <Txt variant="headline" numberOfLines={1}>{f.name}</Txt>
            <Txt variant="caption">
              {f.format.toUpperCase()} · {f.entries.length.toLocaleString('vi-VN')} mục{f.invalid ? ` · ${f.invalid} dòng lỗi` : ''}
              {f.meta?.license ? ` · giấy phép ${f.meta.license}` : ''}
            </Txt>
            {f.errors.slice(0, 3).map((e) => (
              <Txt key={e} variant="caption" color={c.danger}>{e}</Txt>
            ))}
          </View>
        ))}
        <View style={styles.statsRow}>
          <Stat n={p.fresh.length} label="mới" />
          <Stat n={p.duplicates + p.internalDuplicates} label="trùng" />
          <Stat n={p.conflicts.length} label="khác nghĩa" />
          <Stat n={invalid} label="lỗi" />
        </View>
        {!preview.total ? <Txt color={c.danger}>Không tìm thấy mục nào trong tệp. Xem định dạng trong phần trợ giúp bên dưới.</Txt> : null}

        {p.conflicts.length ? (
          <View style={{ gap: space.sm }}>
            <Txt variant="label">Khi từ gốc đã có nghĩa khác</Txt>
            <Segmented
              options={[
                { value: 'keep', label: 'Giữ bản cũ' },
                { value: 'replace', label: 'Dùng bản nhập' },
                { value: 'alt', label: 'Nghĩa phụ' },
              ]}
              value={choice}
              onChange={setChoice}
            />
            {p.conflicts.slice(0, 15).map((x) => (
              <Txt key={x.source} variant="caption">
                {x.source}: {x.existing.target || '(giữ nguyên)'} [{x.existing.packName}] ↔ {x.incoming.target}
              </Txt>
            ))}
            {p.conflicts.length > 15 ? <Txt variant="caption">…và {(p.conflicts.length - 15).toLocaleString('vi-VN')} mục khác</Txt> : null}
          </View>
        ) : null}

        <Txt variant="label">Lưu vào</Txt>
        <Txt variant="caption">Gói riêng: bật/tắt hoặc xoá cả gói sau này. Từ điển của tôi: trộn chung, ưu tiên cao nhất.</Txt>
        <Segmented
          options={[
            { value: 'pack', label: 'Gói riêng' },
            { value: 'user', label: 'Từ điển của tôi' },
          ]}
          value={into}
          onChange={setInto}
        />
        {into === 'pack' ? <TextInput value={name} onChangeText={setName} style={[styles.field, { backgroundColor: c.surfaceAlt, color: c.text }]} placeholder="Tên gói" placeholderTextColor={c.textTertiary} accessibilityLabel="Tên gói" /> : null}
        <Button title={`Nhập ${usable.toLocaleString('vi-VN')} mục`} icon="checkmark" onPress={apply} loading={busy} disabled={!usable && choice !== 'alt'} />
        <Txt variant="caption">
          Định dạng: JSON (“dictionary”: [{'{'}source, target, category…{'}'}]), CSV/TSV (cột source, target…), TXT (mỗi dòng “từ convert = nghĩa”, nghĩa phụ cách bằng “/”). Nguồn của tệp nên là chữ trong bản convert tiếng Việt; mục nguồn chữ Hán vẫn nhập được nhưng chỉ khớp khi truyện có chữ Hán.
        </Txt>
      </ScrollView>
    </Sheet>
  );
}

// ---------- export / backup / packs ----------

function ExportSheet({ visible, packs, onClose, onNotice }: { visible: boolean; packs: PackMeta[]; onClose: () => void; onNotice: (m: string) => void }) {
  const c = useAppColors();
  const [scope, setScope] = useState<'all' | 'user'>('user');
  const [format, setFormat] = useState<DictFormat>('json');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<{ filename: string; text: string; count?: number }>) => {
    setBusy(true);
    try {
      const r = await fn();
      await saveTextFile(r.filename, r.text, r.filename.endsWith('.json') ? 'application/json' : r.filename.endsWith('.csv') ? 'text/csv' : 'text/plain');
      onNotice(`Đã xuất ${r.filename}${r.count !== undefined ? ` (${r.count.toLocaleString('vi-VN')} mục)` : ''}.`);
    } catch (e) {
      Alert.alert('Không xuất được', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const imported = packs.filter((p) => p.kind === 'import');
  return (
    <Sheet visible={visible} onClose={onClose} title="Xuất, sao lưu và gói từ điển" height="85%">
      <ScrollView contentContainerStyle={styles.editor}>
        <Txt variant="label">Xuất</Txt>
        <Segmented options={[{ value: 'user', label: 'Chỉ của tôi' }, { value: 'all', label: 'Toàn bộ' }]} value={scope} onChange={setScope} />
        <Segmented options={[{ value: 'json', label: 'JSON' }, { value: 'csv', label: 'CSV' }, { value: 'tsv', label: 'TSV' }, { value: 'txt', label: 'TXT' }]} value={format} onChange={setFormat} />
        <Button title="Xuất tệp" icon="share-outline" loading={busy} onPress={() => run(() => exportDict(scope, format))} />

        <Txt variant="label" style={{ marginTop: space.md }}>Sao lưu & khôi phục</Txt>
        <Txt variant="caption">Bản sao lưu gồm từ điển của bạn, các gói đã nhập, mục có sẵn đã tắt và thể loại truyện. Khôi phục: bấm “Nhập tệp” và chọn tệp sao lưu.</Txt>
        <Button kind="secondary" title="Tạo bản sao lưu" icon="save-outline" loading={busy} onPress={() => run(async () => backupDict(await allBookIds()))} />

        <Txt variant="label" style={{ marginTop: space.md }}>Gói đã nhập</Txt>
        {imported.length ? (
          imported.map((p) => (
            <View key={p.id} style={[styles.fileCard, { backgroundColor: c.surfaceAlt }]}>
              <View style={styles.switchRow}>
                <View style={{ flex: 1 }}>
                  <Txt variant="headline" numberOfLines={1}>{p.name}</Txt>
                  <Txt variant="caption">{p.count.toLocaleString('vi-VN')} mục · {new Date(p.createdAt).toLocaleDateString('vi-VN')}{p.license ? ` · ${p.license}` : ''}</Txt>
                </View>
                <Switch value={p.enabled} onValueChange={(v) => setPackEnabled(p.id, v)} trackColor={{ true: c.accent }} />
              </View>
              <View style={styles.actions}>
                <Button compact kind="ghost" title="Xuất gói" onPress={() => run(() => exportDict(p.id, 'json'))} />
                <Button compact kind="danger" title="Xoá gói" onPress={() => Alert.alert('Xoá gói?', `Xoá “${p.name}” (${p.count} mục). Không hoàn tác được.`, [{ text: 'Huỷ', style: 'cancel' }, { text: 'Xoá', style: 'destructive', onPress: () => deletePack(p.id).then(() => onNotice(`Đã xoá gói “${p.name}”.`)) }])} />
              </View>
            </View>
          ))
        ) : (
          <Txt variant="caption">Chưa nhập gói nào.</Txt>
        )}
        <Txt variant="caption" style={{ marginTop: space.md }}>
          Từ điển có sẵn: {BUILTIN_INFO.name} — {BUILTIN_INFO.source}, giấy phép {BUILTIN_INFO.license}.
        </Txt>
      </ScrollView>
    </Sheet>
  );
}

async function allBookIds(): Promise<string[]> {
  try {
    return (await BooksRepo.list()).map((b) => b.id);
  } catch {
    return [];
  }
}

const styles = StyleSheet.create({
  header: { padding: space.lg, gap: space.md },
  statsCard: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: space.sm },
  statsRow: { flexDirection: 'row' },
  offline: { flexDirection: 'row', alignItems: 'center', gap: 6, justifyContent: 'center' },
  notice: { borderRadius: radius.md, padding: space.md, flexDirection: 'row' },
  search: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.md, minHeight: 46 },
  searchInput: { flex: 1, fontSize: 16, paddingVertical: 10 },
  filters: { gap: 8, paddingRight: space.lg },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, minHeight: 36, justifyContent: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  listHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  offToggle: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  item: { paddingHorizontal: space.lg, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, gap: 6 },
  pair: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  src: { flex: 1, fontSize: 16 },
  tgt: { flex: 1, fontSize: 16, fontWeight: '600' },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  editor: { padding: space.lg, gap: space.sm, paddingBottom: space.xxl },
  field: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 10, fontSize: 16 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  altChip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
  fileCard: { borderRadius: radius.md, padding: space.md, gap: 4 },
});
