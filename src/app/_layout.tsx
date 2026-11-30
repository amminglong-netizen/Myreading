import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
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
