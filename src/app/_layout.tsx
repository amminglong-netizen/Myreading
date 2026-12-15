import React, { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { EngineHost } from '@/engines/webview/EngineHost';
import { getDb } from '@/storage/db';
import { useLibrary, useSettings } from '@/stores';
import { resumeInterrupted } from '@/services/processing';
import { useAppColors, useIsDark } from '@/ui/theme';
import { Button, EmptyState } from '@/ui/components';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

/** A screen file of an older app version is gone after an update (web): reloading fixes it. */
function isStaleCodeError(error: Error): boolean {
  return /loading (chunk|module|bundle)|failed to (load|fetch)( dynamically imported)? (bundle|module|script)|importing a module script failed|requiring unknown module|unable to resolve module|load failed/i.test(
    `${error?.name ?? ''} ${error?.message ?? ''}`,
  );
}

function reloadWeb() {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('v', Date.now().toString(36));
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

/** Never a blank/black screen: show what failed and offer to retry or reload. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const c = useAppColors();
  const stale = Platform.OS === 'web' && isStaleCodeError(error);
  useEffect(() => {
    if (!stale) return;
    // Reload once automatically (guard against loops).
    const key = 'novel-reader-reloaded-at';
    const last = Number(sessionStorage.getItem(key) ?? 0);
    if (Date.now() - last > 30000) {
      sessionStorage.setItem(key, String(Date.now()));
      reloadWeb();
    }
  }, [stale]);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <EmptyState
        icon="alert-circle-outline"
        title={stale ? 'Đang cập nhật bản mới…' : 'Màn hình này gặp lỗi'}
        message={stale ? 'App vừa có bản cập nhật. Nếu màn hình không tự tải lại, bấm “Tải lại app”.' : `Chi tiết: ${error?.message ?? String(error)}`}
        action={
          <View style={{ gap: 10, alignSelf: 'stretch' }}>
            {Platform.OS === 'web' ? <Button title="Tải lại app" icon="refresh" onPress={reloadWeb} /> : null}
            <Button title="Thử lại" kind={Platform.OS === 'web' ? 'secondary' : 'primary'} onPress={retry} />
          </View>
        }
      />
    </View>
  );
}

export default function RootLayout() {
  const c = useAppColors();
  const dark = useIsDark();
  const [ready, setReady] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await getDb();
        await Promise.all([useSettings.getState().load(), useLibrary.getState().reload()]);
        if (!alive) return;
        setReady(true);
        resumeInterrupted().catch(() => undefined);
      } catch (e) {
        if (alive) setFatal(e instanceof Error ? e.message : String(e));
      } finally {
        SplashScreen.hideAsync().catch(() => undefined);
      }
    })();
    return () => {
      alive = false;
    };
  }, [attempt]);

  const retry = () => {
    setFatal(null);
    setAttempt((n) => n + 1);
  };

  const base = dark ? DarkTheme : DefaultTheme;
  const navTheme = {
    ...base,
    colors: { ...base.colors, background: c.bg, card: c.bg, text: c.text, border: c.border, primary: c.accent },
  };

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider value={navTheme}>
          <StatusBar style={dark ? 'light' : 'dark'} />
          {fatal ? (
            <View style={{ flex: 1, backgroundColor: c.bg }}>
              <EmptyState
                icon="alert-circle-outline"
                title="Không mở được dữ liệu"
                message={`Cơ sở dữ liệu trên máy không khởi tạo được: ${fatal}`}
                action={<Button title="Thử lại" onPress={retry} />}
              />
            </View>
          ) : ready ? (
            <Stack
              screenOptions={{
                headerShadowVisible: false,
                headerStyle: { backgroundColor: c.bg },
                headerTintColor: c.accent,
                headerTitleStyle: { color: c.text, fontWeight: '600' },
                headerBackButtonDisplayMode: 'minimal',
                contentStyle: { backgroundColor: c.bg },
              }}>
              <Stack.Screen name="index" options={{ headerShown: false }} />
              <Stack.Screen name="import" options={{ title: 'Nhập ebook', presentation: 'modal' }} />
              <Stack.Screen name="processing" options={{ title: 'Đang xử lý' }} />
              <Stack.Screen name="settings" options={{ title: 'Cài đặt đọc' }} />
              <Stack.Screen name="dictionary" options={{ title: 'Từ điển Thuần Việt' }} />
              <Stack.Screen name="book/[id]/index" options={{ title: '' }} />
              <Stack.Screen name="book/[id]/toc" options={{ title: 'Mục lục' }} />
              <Stack.Screen name="book/[id]/edit" options={{ title: 'Chỉnh sửa chương' }} />
              <Stack.Screen name="book/[id]/bookmarks" options={{ title: 'Dấu trang' }} />
              <Stack.Screen name="book/[id]/ocr" options={{ title: 'OCR' }} />
              <Stack.Screen name="reader/[id]" options={{ headerShown: false, animation: 'fade', gestureEnabled: true }} />
            </Stack>
          ) : (
            <View style={{ flex: 1, backgroundColor: c.bg }} />
          )}
          <EngineHost />
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
