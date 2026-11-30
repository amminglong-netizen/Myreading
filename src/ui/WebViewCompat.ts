/**
 * react-native-webview 14 declares `class WebView<P = undefined>`, which collapses its props
 * to `never` under React 19 typings. This re-export restores a usable component type.
 */
import type React from 'react';
import { WebView as RNWebView, type WebViewProps } from 'react-native-webview';

export type { WebViewMessageEvent } from 'react-native-webview';

export interface WebViewHandle {
  postMessage: (message: string) => void;
  reload: () => void;
  injectJavaScript: (script: string) => void;
}

export const WebView = RNWebView as unknown as React.ComponentType<WebViewProps & React.RefAttributes<WebViewHandle>>;
