/**
 * Hosts the PDF engine in an invisible WebView. The WebView is only mounted while
 * there is PDF work to do (import, OCR, cover rendering) and is released after a short
 * idle period to keep memory low. If the web process crashes it is restarted and the
 * pending requests fail with a clear error instead of hanging.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, type WebViewHandle, type WebViewMessageEvent } from '../../ui/WebViewCompat';
import { create } from 'zustand';
import { PDF_ENGINE_HTML } from '../generated/pdfEngineHtml';
import { PdfEngineClient } from '../pdf/PdfEngineClient';

const listeners = new Set<(raw: string) => void>();
let webview: WebViewHandle | null = null;

export const pdfEngine = new PdfEngineClient({
  post: (raw) => {
    webview?.postMessage(raw);
  },
  subscribe: (l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
});

interface EngineState {
  users: number;
  mounted: boolean;
  generation: number;
  acquire: () => void;
  release: () => void;
  restart: () => void;
}

const IDLE_RELEASE_MS = 45_000;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

export const useEngineStore = create<EngineState>((set, get) => ({
  users: 0,
  mounted: false,
  generation: 0,
  acquire: () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    set((s) => ({ users: s.users + 1, mounted: true }));
  },
  release: () => {
    set((s) => ({ users: Math.max(0, s.users - 1) }));
    if (get().users === 0) {
      if (idleTimer) clearTimeout(idleTimer);
      // Keep the engine warm for a while (batch imports), then free its memory.
      idleTimer = setTimeout(() => {
        idleTimer = null;
        if (get().users === 0) {
          pdfEngine.resetConnection();
          set({ mounted: false });
        }
      }, IDLE_RELEASE_MS);
    }
  },
  restart: () => set((s) => ({ generation: s.generation + 1 })),
}));

/** Runs `fn` with the engine mounted. */
export async function withPdfEngine<T>(fn: (client: PdfEngineClient) => Promise<T>): Promise<T> {
  useEngineStore.getState().acquire();
  try {
    await pdfEngine.waitReady(30_000);
    return await fn(pdfEngine);
  } finally {
    useEngineStore.getState().release();
  }
}

export function EngineHost() {
  const mounted = useEngineStore((s) => s.mounted);
  const generation = useEngineStore((s) => s.generation);

  if (!mounted) return null;

  const onMessage = (e: WebViewMessageEvent) => {
    const raw = e.nativeEvent.data;
    listeners.forEach((l) => l(raw));
  };

  const crashed = () => {
    pdfEngine.resetConnection();
    useEngineStore.getState().restart();
  };

  return (
    <View style={styles.host} pointerEvents="none">
      <WebView
        key={generation}
        ref={(r) => {
          webview = r;
        }}
        source={{ html: PDF_ENGINE_HTML, baseUrl: 'https://novelreader.local/' }}
        originWhitelist={['*']}
        javaScriptEnabled
        onMessage={onMessage}
        onContentProcessDidTerminate={crashed}
        onRenderProcessGone={crashed}
        cacheEnabled
        incognito={false}
        style={styles.webview}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', width: 2, height: 2, left: -10, top: -10, opacity: 0 },
  webview: { width: 2, height: 2 },
});
