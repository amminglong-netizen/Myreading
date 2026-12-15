import type { ConvertStyle } from '../core/dict/types';
/** Reader settings model, themes and font catalogue. */
import { Platform } from 'react-native';

export type ReadingMode = 'paginated' | 'continuous';
export type ThemeId = 'light' | 'sepia' | 'dark' | 'amoled';
export type TextAlign = 'left' | 'justify';
export type PageDirection = 'ltr' | 'rtl';

export interface ReaderSettings {
  fontId: string;
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  letterSpacing: number;
  paragraphSpacing: number;
  textAlign: TextAlign;
  indent: boolean;
  theme: ThemeId;
  paddingH: number;
  paddingV: number;
  mode: ReadingMode;
  direction: PageDirection;
  tapZones: boolean;
  pageAnimation: boolean;
  keepAwake: boolean;
  /** Show chapters converted to natural Vietnamese ("thuần Việt", offline dictionary). */
  pureViet: boolean;
  /** How freely Thuần Việt rewrites (see core/dict/types STYLES). */
  vietStyle: ConvertStyle;
  /** Show the Gemini "dịch mượt" version of chapters when one exists. */
  showSmooth: boolean;
}

export const DEFAULT_SETTINGS: ReaderSettings = {
  fontId: 'serif',
  fontSize: 19,
  fontWeight: 400,
  lineHeight: 1.65,
  letterSpacing: 0,
  paragraphSpacing: 0.7,
  textAlign: 'justify',
  indent: false,
  theme: 'sepia',
  paddingH: 22,
  paddingV: 20,
  mode: 'paginated',
  direction: 'ltr',
  tapZones: true,
  pageAnimation: true,
  keepAwake: true,
  pureViet: false,
  vietStyle: 'natural',
  showSmooth: true,
};

export const LIMITS = {
  fontSize: { min: 12, max: 36, step: 1 },
  fontWeight: { min: 300, max: 700, step: 100 },
  lineHeight: { min: 1.2, max: 2.4, step: 0.05 },
  letterSpacing: { min: -1, max: 3, step: 0.25 },
  paragraphSpacing: { min: 0, max: 2, step: 0.1 },
  paddingH: { min: 8, max: 48, step: 2 },
  paddingV: { min: 8, max: 64, step: 4 },
} as const;

export interface ReaderTheme {
  id: ThemeId;
  label: string;
  bg: string;
  fg: string;
  muted: string;
  accent: string;
  mark: string;
  chrome: string;
  chromeText: string;
  border: string;
  statusBar: 'light' | 'dark';
}

export const THEMES: Record<ThemeId, ReaderTheme> = {
  light: {
    id: 'light', label: 'Sáng', bg: '#FFFFFF', fg: '#1C1B19', muted: '#7A776F', accent: '#A4612B',
    mark: 'rgba(255, 214, 102, 0.55)', chrome: 'rgba(250,250,248,0.97)', chromeText: '#1C1B19', border: '#E6E3DC', statusBar: 'dark',
  },
  sepia: {
    id: 'sepia', label: 'Sepia', bg: '#F4ECD8', fg: '#3B2F22', muted: '#8C7A62', accent: '#9A5B2A',
    mark: 'rgba(230, 170, 60, 0.45)', chrome: 'rgba(240,231,209,0.97)', chromeText: '#3B2F22', border: '#DDD0B2', statusBar: 'dark',
  },
  dark: {
    id: 'dark', label: 'Tối', bg: '#1E1F22', fg: '#D9D6CF', muted: '#8E8B84', accent: '#E0A46B',
    mark: 'rgba(224, 164, 107, 0.35)', chrome: 'rgba(36,37,41,0.97)', chromeText: '#E8E5DE', border: '#34363B', statusBar: 'light',
  },
  amoled: {
    id: 'amoled', label: 'AMOLED', bg: '#000000', fg: '#BDBAB2', muted: '#77746D', accent: '#D19A62',
    mark: 'rgba(209, 154, 98, 0.35)', chrome: 'rgba(10,10,10,0.97)', chromeText: '#D6D3CC', border: '#222222', statusBar: 'light',
  },
};

export interface ReaderFont {
  id: string;
  label: string;
  css: string;
  /** Font used for the preview label in the native settings UI. */
  preview: string | undefined;
}

/** System fonts with full Vietnamese coverage on both platforms. */
export const FONTS: ReaderFont[] = [
  {
    id: 'serif', label: 'Serif',
    css: `'Iowan Old Style', Palatino, 'Palatino Linotype', Georgia, 'Noto Serif', serif`,
    preview: Platform.OS === 'ios' ? 'Iowan Old Style' : 'serif',
  },
  { id: 'georgia', label: 'Georgia', css: `Georgia, 'Noto Serif', serif`, preview: Platform.OS === 'ios' ? 'Georgia' : 'serif' },
  {
    id: 'times', label: 'Times',
    css: `'Times New Roman', Times, 'Noto Serif', serif`,
    preview: Platform.OS === 'ios' ? 'Times New Roman' : 'serif',
  },
  {
    id: 'sans', label: 'Sans',
    css: `-apple-system, 'SF Pro Text', Roboto, 'Noto Sans', 'Helvetica Neue', sans-serif`,
    preview: undefined,
  },
  {
    id: 'rounded', label: 'Tròn',
    css: `ui-rounded, 'SF Pro Rounded', 'Google Sans', -apple-system, Roboto, sans-serif`,
    preview: undefined,
  },
  { id: 'mono', label: 'Mono', css: `ui-monospace, Menlo, 'Roboto Mono', monospace`, preview: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
];

export function fontById(id: string): ReaderFont {
  return FONTS.find((f) => f.id === id) ?? FONTS[0];
}

/** Settings payload sent to the reader runtime. */
export function runtimeSettings(s: ReaderSettings, safeTop: number, safeBottom: number) {
  const t = THEMES[s.theme];
  return {
    fg: t.fg,
    bg: t.bg,
    muted: t.muted,
    accent: t.accent,
    mark: t.mark,
    fontFamily: fontById(s.fontId).css,
    fontSize: s.fontSize,
    fontWeight: s.fontWeight,
    lineHeight: s.lineHeight,
    letterSpacing: s.letterSpacing,
    paragraphSpacing: s.paragraphSpacing,
    textAlign: s.textAlign,
    indent: s.indent,
    paddingH: s.paddingH,
    paddingTop: safeTop + s.paddingV + 18,
    paddingBottom: safeBottom + s.paddingV + 22,
    tapZones: s.tapZones,
    pageAnimation: s.pageAnimation,
  };
}
