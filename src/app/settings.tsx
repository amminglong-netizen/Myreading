import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Row } from '@/ui/components';
import { useSettings } from '@/stores';
import { fontById, THEMES } from '@/reader/settings';
import { ReadingSettingsPanel } from '@/reader/ReadingSettingsPanel';
import { space } from '@/ui/theme';

/** Global reading settings with a live preview. */
export default function SettingsScreen() {
  const s = useSettings((st) => st.settings);
  const t = THEMES[s.theme];
  const font = fontById(s.fontId);
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={[styles.preview, { borderBottomColor: t.border, paddingHorizontal: s.paddingH }]}>
        <Text
          style={{
            color: t.fg,
            fontFamily: font.preview,
            fontSize: s.fontSize,
            lineHeight: s.fontSize * s.lineHeight,
            letterSpacing: s.letterSpacing,
            textAlign: s.textAlign === 'justify' ? 'justify' : 'left',
            fontWeight: String(s.fontWeight) as '400',
          }}
          numberOfLines={4}>
          {s.indent ? '  ' : ''}Gió núi thổi qua rặng tre, mặt hồ phẳng lặng như gương. Thiếu niên ngẩng đầu nhìn về phía xa, nơi mây trắng vờn quanh đỉnh núi.
        </Text>
      </View>
      <View style={{ backgroundColor: t.bg }}>
        <Row icon="book-outline" title="Từ điển Thuần Việt" subtitle="Tìm, thêm, sửa, nhập/xuất từ điển — không cần mạng" onPress={() => router.push('/dictionary')} />
      </View>
      <ReadingSettingsPanel theme={t} />
    </View>
  );
}

const styles = StyleSheet.create({
  preview: { paddingVertical: space.lg, borderBottomWidth: StyleSheet.hairlineWidth },
});
