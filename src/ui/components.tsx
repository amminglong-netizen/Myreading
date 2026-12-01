/** Small design-system primitives shared by all screens. */
import React from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { radius, SERIF, space, useAppColors } from './theme';

export type IconName = React.ComponentProps<typeof Ionicons>['name'];

export function Txt({
  children,
  variant = 'body',
  color,
  style,
  numberOfLines,
  selectable,
}: {
  children: React.ReactNode;
  variant?: 'display' | 'title' | 'headline' | 'body' | 'callout' | 'caption' | 'label';
  color?: string;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  selectable?: boolean;
}) {
  const c = useAppColors();
  return (
    <Text
      numberOfLines={numberOfLines}
      selectable={selectable}
      style={[styles[variant], { color: color ?? (variant === 'caption' || variant === 'label' ? c.textSecondary : c.text) }, style]}>
      {children}
    </Text>
  );
}

type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  title,
  onPress,
  kind = 'primary',
  icon,
  disabled,
  loading,
  style,
  compact,
}: {
  title: string;
  onPress: () => void;
  kind?: ButtonKind;
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}) {
  const c = useAppColors();
  const bg = kind === 'primary' ? c.accent : kind === 'secondary' ? c.surfaceAlt : kind === 'danger' ? 'transparent' : 'transparent';
  const fg = kind === 'primary' ? c.accentText : kind === 'danger' ? c.danger : kind === 'ghost' ? c.accent : c.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        compact && styles.buttonCompact,
        { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.75 : 1 },
        kind === 'danger' && { borderWidth: StyleSheet.hairlineWidth, borderColor: c.danger },
        style,
      ]}>
      {loading ? (
        <ActivityIndicator color={fg} size="small" />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={compact ? 16 : 18} color={fg} /> : null}
          <Text style={[styles.buttonText, compact && { fontSize: 14 }, { color: fg }]}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

export function IconButton({
  name,
  onPress,
  color,
  size = 22,
  label,
  active,
  disabled,
  style,
}: {
  name: IconName;
  onPress: () => void;
  color?: string;
  size?: number;
  label: string;
  active?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useAppColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.iconButton,
        active && { backgroundColor: c.accentSoft },
        { opacity: disabled ? 0.35 : pressed ? 0.55 : 1 },
        style,
      ]}>
      <Ionicons name={name} size={size} color={color ?? (active ? c.accent : c.text)} />
    </Pressable>
  );
}

export function Card({ children, style, onPress }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; onPress?: PressableProps['onPress'] }) {
  const c = useAppColors();
  const base = [styles.card, { backgroundColor: c.surface, borderColor: c.border }, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [...base, pressed && { opacity: 0.8 }]}>
      {children}
    </Pressable>
  );
}

export function ProgressBar({ value, height = 4, color, track }: { value: number; height?: number; color?: string; track?: string }) {
  const c = useAppColors();
  const pct = Math.max(0, Math.min(1, value || 0));
  return (
    <View style={{ height, borderRadius: height, backgroundColor: track ?? c.surfaceAlt, overflow: 'hidden' }}>
      <View style={{ width: `${pct * 100}%`, height, backgroundColor: color ?? c.accent, borderRadius: height }} />
    </View>
  );
}

export function Stepper({
  label,
  value,
  display,
  onChange,
  min,
  max,
  step,
  color,
}: {
  label: string;
  value: number;
  display?: string;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
  color?: { text: string; muted: string; surface: string };
}) {
  const c = useAppColors();
  const text = color?.text ?? c.text;
  const surface = color?.surface ?? c.surfaceAlt;
  const round = (v: number) => Math.round(v / step) * step;
  const set = (v: number) => onChange(Number(Math.min(max, Math.max(min, round(v))).toFixed(3)));
  return (
    <View style={styles.stepperRow}>
      <Text style={[styles.stepperLabel, { color: color?.muted ?? c.textSecondary }]}>{label}</Text>
      <View style={[styles.stepper, { backgroundColor: surface }]}>
        <Pressable accessibilityLabel={`Giảm ${label}`} hitSlop={6} onPress={() => set(value - step)} disabled={value <= min} style={styles.stepperBtn}>
          <Ionicons name="remove" size={18} color={value <= min ? c.textTertiary : text} />
        </Pressable>
        <Text style={[styles.stepperValue, { color: text }]}>{display ?? String(value)}</Text>
        <Pressable accessibilityLabel={`Tăng ${label}`} hitSlop={6} onPress={() => set(value + step)} disabled={value >= max} style={styles.stepperBtn}>
          <Ionicons name="add" size={18} color={value >= max ? c.textTertiary : text} />
        </Pressable>
      </View>
    </View>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  colors,
}: {
  options: { value: T; label: string; icon?: IconName }[];
  value: T;
  onChange: (v: T) => void;
  colors?: { text: string; surface: string; active: string; activeText: string };
}) {
  const c = useAppColors();
  return (
    <View style={[styles.segmented, { backgroundColor: colors?.surface ?? c.surfaceAlt }]}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(o.value)}
            style={[styles.segment, active && { backgroundColor: colors?.active ?? c.surface }]}>
            {o.icon ? <Ionicons name={o.icon} size={16} color={active ? colors?.activeText ?? c.text : colors?.text ?? c.textSecondary} /> : null}
            <Text
              numberOfLines={1}
              style={[styles.segmentText, { color: active ? colors?.activeText ?? c.text : colors?.text ?? c.textSecondary }]}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Sheet({
  visible,
  onClose,
  title,
  children,
  background,
  textColor,
  height,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  background?: string;
  textColor?: string;
  height?: number | `${number}%`;
}) {
  const c = useAppColors();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: c.overlay }]} onPress={onClose} accessibilityLabel="Đóng" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.sheetWrap} pointerEvents="box-none">
      <View
        style={[
          styles.sheet,
          { backgroundColor: background ?? c.surface, paddingBottom: insets.bottom + space.md },
          height !== undefined && { height },
        ]}>
        <View style={styles.grabber} />
        {title ? (
          <View style={styles.sheetHeader}>
            <Text style={[styles.headline, { color: textColor ?? c.text, flex: 1 }]}>{title}</Text>
            <IconButton name="close" label="Đóng" onPress={onClose} color={textColor ?? c.text} />
          </View>
        ) : null}
        {children}
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function EmptyState({ icon, title, message, action }: { icon: IconName; title: string; message: string; action?: React.ReactNode }) {
  const c = useAppColors();
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: c.accentSoft }]}>
        <Ionicons name={icon} size={34} color={c.accent} />
      </View>
      <Txt variant="title" style={{ textAlign: 'center' }}>
        {title}
      </Txt>
      <Txt variant="callout" color={c.textSecondary} style={{ textAlign: 'center', maxWidth: 320 }}>
        {message}
      </Txt>
      {action}
    </View>
  );
}

export function Row({
  icon,
  title,
  subtitle,
  onPress,
  right,
  destructive,
}: {
  icon?: IconName;
  title: string;
  subtitle?: string;
  onPress?: () => void;
  right?: React.ReactNode;
  destructive?: boolean;
}) {
  const c = useAppColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.surfaceAlt }]}>
      {icon ? <Ionicons name={icon} size={20} color={destructive ? c.danger : c.accent} style={{ width: 26 }} /> : null}
      <View style={{ flex: 1 }}>
        <Text style={[styles.body, { color: destructive ? c.danger : c.text }]}>{title}</Text>
        {subtitle ? <Text style={[styles.caption, { color: c.textSecondary, marginTop: 2 }]}>{subtitle}</Text> : null}
      </View>
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={18} color={c.textTertiary} /> : null)}
    </Pressable>
  );
}

export function Divider({ inset = 0 }: { inset?: number }) {
  const c = useAppColors();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: inset }} />;
}

export function Badge({ text, tone = 'neutral' }: { text: string; tone?: 'neutral' | 'accent' | 'warning' | 'danger' | 'success' }) {
  const c = useAppColors();
  const map = {
    neutral: [c.surfaceAlt, c.textSecondary],
    accent: [c.accentSoft, c.accent],
    warning: [c.accentSoft, c.warning],
    danger: [c.surfaceAlt, c.danger],
    success: [c.surfaceAlt, c.success],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      <Text style={[styles.badgeText, { color: fg }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  display: { fontFamily: SERIF, fontSize: 32, lineHeight: 38, fontWeight: '600', letterSpacing: -0.3 },
  title: { fontFamily: SERIF, fontSize: 22, lineHeight: 28, fontWeight: '600' },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 22 },
  callout: { fontSize: 15, lineHeight: 21 },
  caption: { fontSize: 13, lineHeight: 18 },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '600', letterSpacing: 0.6, textTransform: 'uppercase' },
  button: {
    minHeight: 48,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  buttonCompact: { minHeight: 36, paddingHorizontal: space.md, borderRadius: radius.sm },
  buttonText: { fontSize: 16, fontWeight: '600' },
  iconButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.lg },
  stepperRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6 },
  stepperLabel: { fontSize: 15 },
  stepper: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.md, overflow: 'hidden' },
  stepperBtn: { width: 44, height: 36, alignItems: 'center', justifyContent: 'center' },
  stepperValue: { minWidth: 56, textAlign: 'center', fontSize: 15, fontVariant: ['tabular-nums'], fontWeight: '600' },
  segmented: { flexDirection: 'row', borderRadius: radius.md, padding: 3, gap: 3 },
  segment: {
    flex: 1,
    minHeight: 36,
    borderRadius: radius.sm + 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 6,
  },
  segmentText: { fontSize: 14, fontWeight: '600' },
  sheetWrap: { position: 'absolute', left: 0, right: 0, bottom: 0, top: 0, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingTop: space.sm,
    maxHeight: '88%',
  },
  grabber: { alignSelf: 'center', width: 36, height: 5, borderRadius: 3, backgroundColor: 'rgba(128,128,128,0.4)', marginBottom: space.sm },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingBottom: space.sm },
  empty: { alignItems: 'center', justifyContent: 'center', padding: space.xxl, gap: space.md, flex: 1 },
  emptyIcon: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 14, paddingHorizontal: space.lg },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, alignSelf: 'flex-start' },
  badgeText: { fontSize: 12, fontWeight: '600' },
});
