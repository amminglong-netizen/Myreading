import { Platform, useColorScheme } from 'react-native';

export interface AppColors {
  bg: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  accent: string;
  accentText: string;
  accentSoft: string;
  border: string;
  danger: string;
  success: string;
  warning: string;
  overlay: string;
}

const light: AppColors = {
  bg: '#F7F4EE',
  surface: '#FFFFFF',
  surfaceAlt: '#EFEBE3',
  text: '#1D1B18',
  textSecondary: '#6F695F',
  textTertiary: '#A39D92',
  accent: '#9A5B2A',
  accentText: '#FFFFFF',
  accentSoft: '#F1E4D6',
  border: '#E5DFD4',
  danger: '#B3261E',
  success: '#2E7D4F',
  warning: '#A86A00',
  overlay: 'rgba(20, 16, 10, 0.38)',
};

const dark: AppColors = {
  bg: '#121211',
  surface: '#1C1B19',
  surfaceAlt: '#262522',
  text: '#EDE9E1',
  textSecondary: '#A9A398',
  textTertiary: '#6E6960',
  accent: '#E0A46B',
  accentText: '#1A120A',
  accentSoft: '#3A2B1D',
  border: '#2E2D29',
  danger: '#F2B8B5',
  success: '#7FD19B',
  warning: '#F0C36B',
  overlay: 'rgba(0, 0, 0, 0.55)',
};

export function useAppColors(): AppColors {
  return useColorScheme() === 'dark' ? dark : light;
}

export function useIsDark(): boolean {
  return useColorScheme() === 'dark';
}

export const SERIF = Platform.select({ ios: 'Iowan Old Style', android: 'serif', default: 'serif' });

export const radius = { sm: 8, md: 12, lg: 18, xl: 24 };
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
