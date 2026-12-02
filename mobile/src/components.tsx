/**
 * MedSwift shared UI kit — the pieces every Stitch screen reuses: cards,
 * chips, stat blocks, section headers, the SOS pulse ring, and the tab bars.
 * Built on the theme tokens only.
 */
import React from "react";
import { Pressable, StyleSheet, Text, View, ViewStyle, TextStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors as C, radius as R, spacing as S, type as T, fontFamily as F } from "./theme";

export function Screen({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View style={[{ flex: 1, backgroundColor: C.surface }, style]}>{children}</View>;
}

export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return (
    <View
      style={[
        {
          backgroundColor: C.cardBg,
          borderRadius: R.lg,
          padding: S.lg,
          borderWidth: 1,
          borderColor: C.outlineVariant,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function SectionHeader({ title, action }: { title: string; action?: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: S.md }}>
      <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>{title}</Text>
      {action ? (
        <Text style={[T.labelMd, { color: C.clinicalTeal, fontFamily: F.bodySemibold }]}>{action}</Text>
      ) : null}
    </View>
  );
}

export function Chip({
  label,
  icon,
  active,
  onPress,
}: {
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  active?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: S.md,
        paddingVertical: 8,
        borderRadius: R.full,
        backgroundColor: active ? C.primaryContainer : C.surfaceLow,
        borderWidth: 1,
        borderColor: active ? C.clinicalTeal : C.outlineVariant,
      }}
    >
      {icon ? <Ionicons name={icon} size={14} color={active ? C.onPrimaryContainer : C.onSurfaceVariant} /> : null}
      <Text style={[T.labelMd, { color: active ? C.onPrimaryContainer : C.onSurfaceVariant, fontFamily: F.bodySemibold }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function StatBlock({ value, label, tone }: { value: string; label: string; tone?: "accent" }) {
  return (
    <View style={{ alignItems: "center", flex: 1 }}>
      <Text style={[T.titleLg, { color: tone === "accent" ? C.clinicalTeal : C.onSurface, fontFamily: F.display }]}>
        {value}
      </Text>
      <Text style={[T.labelSm, { color: C.onSurfaceVariant, marginTop: 2 }]}>{label}</Text>
    </View>
  );
}

export function PrimaryButton({
  label,
  icon,
  onPress,
  disabled,
  tone = "primary",
  style,
}: {
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  onPress?: () => void;
  disabled?: boolean;
  tone?: "primary" | "sos" | "success" | "outline";
  style?: ViewStyle;
}) {
  const bg =
    tone === "sos" ? C.sosCrimson : tone === "success" ? C.liveEmerald : tone === "outline" ? C.cardBg : C.primary;
  const fg = tone === "outline" ? C.primary : C.onPrimary;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          paddingVertical: 14,
          borderRadius: R.default,
          backgroundColor: bg,
          borderWidth: tone === "outline" ? 1.5 : 0,
          borderColor: C.clinicalTeal,
          opacity: disabled ? 0.5 : pressed ? 0.9 : 1,
        },
        style,
      ]}
    >
      {icon ? <Ionicons name={icon} size={18} color={fg} /> : null}
      <Text style={[T.labelLg, { color: fg, fontFamily: F.bodySemibold }]}>{label}</Text>
    </Pressable>
  );
}

export function ListRow({
  icon,
  title,
  subtitle,
  right,
  onPress,
  iconBg = C.primaryContainer,
  iconColor = C.onPrimaryContainer,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
  right?: string;
  onPress?: () => void;
  iconBg?: string;
  iconColor?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: S.md,
        padding: S.md,
        borderRadius: R.default,
        backgroundColor: pressed ? C.surfaceLow : C.cardBg,
        borderWidth: 1,
        borderColor: C.outlineVariant,
      })}
    >
      <View style={{ width: 40, height: 40, borderRadius: R.sm, backgroundColor: iconBg, alignItems: "center", justifyContent: "center" }}>
        <Ionicons name={icon} size={20} color={iconColor} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>{title}</Text>
        {subtitle ? <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2 }]}>{subtitle}</Text> : null}
      </View>
      {right ? <Text style={[T.labelMd, { color: C.clinicalTeal, fontFamily: F.bodySemibold }]}>{right}</Text> : <Ionicons name="chevron-forward" size={18} color={C.outline} />}
    </Pressable>
  );
}

/** The pulsing SOS ring — the signature element of screen 1. */
export function SosPulseRing({ size = 200 }: { size?: number }) {
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <View
        style={{
          position: "absolute",
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: "rgba(239,68,68,0.25)",
        }}
      />
      <View
        style={{
          position: "absolute",
          width: size * 0.8,
          height: size * 0.8,
          borderRadius: (size * 0.8) / 2,
          backgroundColor: "rgba(239,68,68,0.35)",
        }}
      />
      <View
        style={{
          width: size * 0.62,
          height: size * 0.62,
          borderRadius: (size * 0.62) / 2,
          backgroundColor: C.sosCrimson,
          alignItems: "center",
          justifyContent: "center",
          elevation: 8,
        }}
      >
        <Ionicons name="medical" size={size * 0.2} color={C.onError} />
        <Text style={[T.labelSm, { color: C.onError, fontFamily: F.bodySemibold, marginTop: 2 }]}>TAP TO SOS</Text>
      </View>
    </View>
  );
}

export function Badge({ label, tone }: { label: string; tone: "success" | "error" | "info" | "warn" }) {
  const map = {
    success: { bg: C.successContainer, fg: C.onSuccessContainer },
    error: { bg: C.errorContainer, fg: C.onErrorContainer },
    info: { bg: C.primaryContainer, fg: C.onPrimaryContainer },
    warn: { bg: "#FEF3C7", fg: "#92400E" },
  }[tone];
  return (
    <View style={{ alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 3, borderRadius: R.full, backgroundColor: map.bg }}>
      <Text style={[T.labelSm, { color: map.fg, fontFamily: F.bodySemibold }]}>{label}</Text>
    </View>
  );
}

/** Vitals grid used by screens 5 and 9. */
export function VitalTile({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1, backgroundColor: C.surfaceLow, borderRadius: R.sm, padding: S.md }}>
      <Text style={[T.labelSm, { color: C.onSurfaceVariant }]}>{label}</Text>
      <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.bodySemibold, marginTop: 2 }]}>{value}</Text>
    </View>
  );
}

export const tabBarStyle: ViewStyle = {
  backgroundColor: C.cardBg,
  borderTopColor: C.outlineVariant,
  height: 84,
  paddingTop: 6,
};

export const tabLabelStyle: TextStyle = { fontSize: 11, fontWeight: "600" };
