/** Reading customisation controls, shared by the Settings screen and the in-reader sheet. */
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSettings } from '../stores';
import { FONTS, LIMITS, THEMES, type ReaderTheme, type ThemeId } from './settings';
import { Segmented, Stepper } from '../ui/components';
import { radius, space } from '../ui/theme';

export function ReadingSettingsPanel({ theme, compact }: { theme: ReaderTheme; compact?: boolean }) {
  const { settings: s, update, reset } = useSettings();
  const colors = { text: theme.chromeText, muted: theme.muted, surface: theme.id === 'amoled' || theme.id === 'dark' ? '#2B2C30' : 'rgba(0,0,0,0.06)' };
  const seg = { text: theme.muted, surface: colors.surface, active: theme.bg, activeText: theme.chromeText };

  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.lg }} keyboardShouldPersistTaps="handled">
      <Section theme={theme} title="CHẾ ĐỘ ĐỌC">
        <Segmented
          value={s.mode}
          onChange={(mode) => update({ mode })}
          colors={seg}
          options={[
            { value: 'paginated', label: 'Lật trang', icon: 'book-outline' },
            { value: 'continuous', label: 'Cuộn dọc', icon: 'reorder-four-outline' },
          ]}
        />
      </Section>

      <Section theme={theme} title="GIAO DIỆN">
        <View style={styles.themes}>
          {(Object.keys(THEMES) as ThemeId[]).map((id) => {
            const t = THEMES[id];
            const active = s.theme === id;
            return (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityLabel={`Giao diện ${t.label}`}
                onPress={() => update({ theme: id })}
                style={[styles.themeChip, { backgroundColor: t.bg, borderColor: active ? theme.accent : 'rgba(128,128,128,0.35)', borderWidth: active ? 2 : 1 }]}>
                <Text style={{ color: t.fg, fontSize: 18, fontWeight: '600' }}>Aa</Text>
                <Text style={{ color: t.muted, fontSize: 11, marginTop: 2 }}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </Section>

      <Section theme={theme} title="PHÔNG CHỮ">
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          {FONTS.map((f) => {
            const active = s.fontId === f.id;
            return (
              <Pressable
                key={f.id}
                onPress={() => update({ fontId: f.id })}
                style={[styles.fontChip, { backgroundColor: active ? theme.accent : colors.surface }]}>
                <Text style={{ color: active ? theme.bg : theme.chromeText, fontFamily: f.preview, fontSize: 16 }}>{f.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <Stepper label="Cỡ chữ" value={s.fontSize} display={`${s.fontSize}`} onChange={(fontSize) => update({ fontSize })} {...LIMITS.fontSize} color={colors} />
        <Stepper label="Độ đậm" value={s.fontWeight} onChange={(fontWeight) => update({ fontWeight })} {...LIMITS.fontWeight} color={colors} />
        <Stepper label="Giãn dòng" value={s.lineHeight} display={s.lineHeight.toFixed(2)} onChange={(lineHeight) => update({ lineHeight })} {...LIMITS.lineHeight} color={colors} />
        <Stepper label="Giãn chữ" value={s.letterSpacing} display={s.letterSpacing.toFixed(2)} onChange={(letterSpacing) => update({ letterSpacing })} {...LIMITS.letterSpacing} color={colors} />
        <Stepper
          label="Cách đoạn"
          value={s.paragraphSpacing}
          display={s.paragraphSpacing.toFixed(1)}
          onChange={(paragraphSpacing) => update({ paragraphSpacing })}
          {...LIMITS.paragraphSpacing}
          color={colors}
        />
        <Segmented
          value={s.textAlign}
          onChange={(textAlign) => update({ textAlign })}
          colors={seg}
          options={[
            { value: 'left', label: 'Căn trái', icon: 'reorder-three-outline' },
            { value: 'justify', label: 'Căn đều', icon: 'menu-outline' },
          ]}
        />
        <Toggle theme={theme} label="Thụt đầu dòng" value={s.indent} onChange={(indent) => update({ indent })} />
      </Section>

      <Section theme={theme} title="BỐ CỤC">
        <Stepper label="Lề hai bên" value={s.paddingH} onChange={(paddingH) => update({ paddingH })} {...LIMITS.paddingH} color={colors} />
        <Stepper label="Lề trên/dưới" value={s.paddingV} onChange={(paddingV) => update({ paddingV })} {...LIMITS.paddingV} color={colors} />
        <Text style={{ color: theme.muted, fontSize: 13 }}>Hướng lật trang</Text>
        <Segmented
          value={s.direction}
          onChange={(direction) => update({ direction })}
          colors={seg}
          options={[
            { value: 'ltr', label: 'Trái → phải' },
            { value: 'rtl', label: 'Phải → trái' },
          ]}
        />
        {!compact ? (
          <>
            <Toggle theme={theme} label="Chạm cạnh màn hình để lật trang" value={s.tapZones} onChange={(tapZones) => update({ tapZones })} />
            <Toggle theme={theme} label="Hiệu ứng lật trang" value={s.pageAnimation} onChange={(pageAnimation) => update({ pageAnimation })} />
            <Toggle theme={theme} label="Giữ màn hình sáng khi đọc" value={s.keepAwake} onChange={(keepAwake) => update({ keepAwake })} />
          </>
        ) : null}
      </Section>

      <Pressable onPress={reset} style={{ alignSelf: 'center', padding: space.sm }}>
        <Text style={{ color: theme.accent, fontWeight: '600' }}>Khôi phục mặc định</Text>
      </Pressable>
    </ScrollView>
  );
}

function Section({ title, children, theme }: { title: string; children: React.ReactNode; theme: ReaderTheme }) {
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionTitle, { color: theme.muted }]}>{title}</Text>
      {children}
    </View>
  );
}

function Toggle({ label, value, onChange, theme }: { label: string; value: boolean; onChange: (v: boolean) => void; theme: ReaderTheme }) {
  return (
    <View style={styles.toggle}>
      <Text style={{ color: theme.chromeText, fontSize: 15, flex: 1 }}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: theme.accent }} />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.sm },
  sectionTitle: { fontSize: 12, fontWeight: '700', letterSpacing: 0.8 },
  themes: { flexDirection: 'row', gap: space.sm },
  themeChip: { flex: 1, height: 64, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  fontChip: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.md },
  toggle: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
});
