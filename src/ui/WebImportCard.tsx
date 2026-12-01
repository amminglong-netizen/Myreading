/** "Nhập từ link truyện": paste a chapter link, preview it, choose a range, download. */
import React, { useState } from 'react';
import { Platform, StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { DEFAULT_PROXIES, getNetSettings, previewLink, setNetSettings, startWebImport, type WebPreview } from '../services/webImport';
import { Button, Card, Txt } from './components';
import { radius, space, useAppColors } from './theme';

export function WebImportCard() {
  const c = useAppColors();
  const [link, setLink] = useState('');
  const [preview, setPreview] = useState<WebPreview | null>(null);
  const [title, setTitle] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState<'check' | 'start' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showProxy, setShowProxy] = useState(false);
  const [proxy, setProxy] = useState('');

  const input = [styles.input, { backgroundColor: c.surfaceAlt, color: c.text }];

  const check = async () => {
    setBusy('check');
    setError(null);
    setPreview(null);
    try {
      const p = await previewLink(link);
      setPreview(p);
      setTitle(p.novelTitle);
      setFrom(String(p.number));
      setTo(String(p.number + 99));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const a = parseInt(from, 10);
  const b = parseInt(to, 10);
  const rangeOk = Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b >= a && b - a < 5000;
  const count = rangeOk ? b - a + 1 : 0;

  const start = async () => {
    if (!preview || !rangeOk) return;
    setBusy('start');
    try {
      await startWebImport({
        template: preview.template,
        from: a,
        to: b,
        title,
        author: preview.author,
        host: new URL(preview.url).hostname,
      });
      router.replace('/processing');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const toggleProxy = async () => {
    if (!showProxy) setProxy((await getNetSettings()).customProxy);
    setShowProxy(!showProxy);
  };

  return (
    <Card style={{ gap: space.md, marginBottom: space.sm }}>
      <Txt variant="title">{Platform.OS === 'web' ? 'Hoặc: tải trực tiếp từ link' : 'Nhập từ link truyện'}</Txt>
      <Txt variant="callout" color={c.textSecondary}>
        {Platform.OS === 'web'
          ? 'Dán link một chương. Trên trình duyệt, cách này phải đi qua proxy nên có thể không chạy với mọi trang.'
          : 'Dán link một chương (ví dụ …/truyen/ten-truyen/chuong-402). App tải các chương về máy để đọc offline và sao chép.'}
      </Txt>
      <TextInput
        value={link}
        onChangeText={(t) => {
          setLink(t);
          setPreview(null);
          setError(null);
        }}
        placeholder="https://…/chuong-1"
        placeholderTextColor={c.textTertiary}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        inputMode="url"
        style={input}
      />
      {!preview ? <Button title="Kiểm tra link" icon="link-outline" onPress={check} loading={busy === 'check'} disabled={!link.trim()} /> : null}
      {error ? (
        <Txt variant="caption" color={c.danger}>
          {error}
        </Txt>
      ) : null}

      {preview ? (
        <View style={{ gap: space.sm }}>
          <View style={[styles.preview, { backgroundColor: c.surfaceAlt }]}>
            <Txt variant="caption">Đọc được chương:</Txt>
            <Txt variant="headline">{preview.chapter.title ?? `Chương ${preview.number}`}</Txt>
            <Txt variant="callout" numberOfLines={3} color={c.textSecondary}>
              {preview.chapter.paragraphs.slice(0, 2).join(' ')}
            </Txt>
            <Txt variant="caption">
              {preview.chapter.paragraphs.length} đoạn · {preview.chapter.paragraphs.reduce((n, p) => n + p.length, 0).toLocaleString('vi-VN')} ký tự
            </Txt>
          </View>
          <Txt variant="caption">Tên truyện</Txt>
          <TextInput value={title} onChangeText={setTitle} style={input} placeholder="Tên truyện" placeholderTextColor={c.textTertiary} />
          <View style={styles.range}>
            <Txt variant="callout" color={c.textSecondary}>
              Từ chương
            </Txt>
            <TextInput value={from} onChangeText={(t) => setFrom(t.replace(/\D/g, ''))} keyboardType="number-pad" inputMode="numeric" style={[input, styles.num]} />
            <Txt variant="callout" color={c.textSecondary}>
              đến
            </Txt>
            <TextInput value={to} onChangeText={(t) => setTo(t.replace(/\D/g, ''))} keyboardType="number-pad" inputMode="numeric" style={[input, styles.num]} />
          </View>
          <Txt variant="caption">Nếu truyện có ít chương hơn, app tự dừng ở chương cuối cùng. Mỗi chương mất khoảng 1–2 giây.</Txt>
          <Button title={rangeOk ? `Tải ${count} chương` : 'Khoảng chương không hợp lệ'} icon="download-outline" onPress={start} loading={busy === 'start'} disabled={!rangeOk} />
          <Button title="Đổi link khác" kind="ghost" compact onPress={() => setPreview(null)} />
        </View>
      ) : null}

      <Button title={showProxy ? 'Ẩn cài đặt proxy' : 'Cài đặt proxy (nâng cao)'} kind="ghost" compact onPress={toggleProxy} />
      {showProxy ? (
        <View style={{ gap: space.sm }}>
          <Txt variant="caption">
            Trên web, trang truyện được tải qua proxy công cộng ({DEFAULT_PROXIES.map((p) => new URL(p.replace('{url}', '')).hostname).join(', ')}). Có thể nhập proxy riêng, dùng {'{url}'} cho vị trí link.
          </Txt>
          <TextInput
            value={proxy}
            onChangeText={setProxy}
            placeholder="https://proxy-cua-ban.workers.dev/?url={url}"
            placeholderTextColor={c.textTertiary}
            autoCapitalize="none"
            autoCorrect={false}
            style={input}
          />
          <Button compact kind="secondary" title="Lưu proxy" onPress={() => setNetSettings({ customProxy: proxy.trim() }).then(() => setShowProxy(false))} />
        </View>
      ) : null}
      <Txt variant="caption">Chỉ tải truyện từ nguồn bạn được phép đọc.</Txt>
    </Card>
  );
}

const styles = StyleSheet.create({
  input: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 11, fontSize: 16 },
  preview: { borderRadius: radius.md, padding: space.md, gap: 4 },
  range: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  num: { width: 84, textAlign: 'center' },
});
