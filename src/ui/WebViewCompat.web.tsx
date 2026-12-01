/**
 * Web build: a WebView-compatible component rendered as an <iframe srcdoc>. The page's
 * `window.ReactNativeWebView.postMessage` is shimmed to post to this window, so the PDF
 * engine and reader runtimes run unchanged in the browser.
 */
import React, { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

export interface WebViewMessageEvent {
  nativeEvent: { data: string };
}

export interface WebViewHandle {
  postMessage: (message: string) => void;
  reload: () => void;
  injectJavaScript: (script: string) => void;
}

interface Props {
  source: { html: string; baseUrl?: string };
  onMessage?: (e: WebViewMessageEvent) => void;
  onLoadStart?: () => void;
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  [key: string]: any;
}

const SHIM =
  '<script>window.ReactNativeWebView={postMessage:function(d){window.parent.postMessage({__rnwv:1,data:d},"*")}};</script>';

function inject(html: string): string {
  const i = html.indexOf('<head>');
  return i >= 0 ? html.slice(0, i + 6) + SHIM + html.slice(i + 6) : SHIM + html;
}

export const WebView = forwardRef<WebViewHandle, Props>(function WebView(props, ref) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [generation, setGeneration] = useState(0);
  const html = useMemo(() => inject(props.source.html), [props.source.html]);
  const onMessage = useRef(props.onMessage);
  const onLoadStart = useRef(props.onLoadStart);

  useEffect(() => {
    onMessage.current = props.onMessage;
    onLoadStart.current = props.onLoadStart;
  });

  useEffect(() => {
    const handler = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const d = e.data as { __rnwv?: number; data?: string } | null;
      if (d && d.__rnwv && typeof d.data === 'string') onMessage.current?.({ nativeEvent: { data: d.data } });
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  useLayoutEffect(() => {
    onLoadStart.current?.();
  }, [generation]);

  useImperativeHandle(
    ref,
    () => ({
      postMessage: (m: string) => frame.current?.contentWindow?.postMessage(m, '*'),
      reload: () => setGeneration((g) => g + 1),
      injectJavaScript: (s: string) => {
        try {
          (frame.current?.contentWindow as unknown as { eval: (code: string) => void } | null)?.eval(s);
        } catch {
          // ignore
        }
      },
    }),
    [],
  );

  return (
    <View style={[{ flex: 1, overflow: 'hidden' }, props.containerStyle, props.style]}>
      {React.createElement('iframe', {
        key: generation,
        ref: frame,
        srcDoc: html,
        title: 'content',
        allow: 'clipboard-write',
        style: { flex: 1, border: 0, width: '100%', height: '100%', display: 'block', background: 'transparent' },
      })}
    </View>
  );
});
