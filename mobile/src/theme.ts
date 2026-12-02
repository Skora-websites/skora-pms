/**
 * MedSwift design system — ported 1:1 from the Stitch screen specs
 * (stitch_medswift_emergency_healthcare_app screens' tailwind config).
 *
 * Every screen imports from here; no screen hardcodes a color or radius.
 */
export const colors = {
  clinicalTeal: "#0D9488",
  deepSlateNavy: "#0F172A",
  sosCrimson: "#EF4444",
  sosTint: "#FEF2F2",
  liveEmerald: "#10B981",
  canvasBg: "#F8FAFC",
  cardBg: "#FFFFFF",
  primary: "#006A61",
  onPrimary: "#FFFFFF",
  primaryContainer: "#CCFBF1",
  onPrimaryContainer: "#003732",
  secondary: "#274D48",
  secondaryContainer: "#E6F4F0",
  onSecondaryContainer: "#0E3632",
  surface: "#F8FAFC",
  surfaceLowest: "#FFFFFF",
  surfaceLow: "#F1F5F9",
  surfaceContainer: "#E2E8F0",
  surfaceHigh: "#CBD5E1",
  onSurface: "#0F172A",
  onSurfaceVariant: "#475569",
  outline: "#94A3B8",
  outlineVariant: "#E2E8F0",
  error: "#DC2626",
  onError: "#FFFFFF",
  errorContainer: "#FEF2F2",
  onErrorContainer: "#991B1B",
  success: "#047857",
  successContainer: "#D1FAE5",
  onSuccessContainer: "#064E3B",
} as const;

export const radius = {
  sm: 8,
  default: 12,
  md: 12,
  lg: 16,
  xl: 24,
  full: 9999,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  page: 16,
} as const;

export const type = {
  displayLg: { fontSize: 28, lineHeight: 34, fontWeight: "700" as const },
  headlineLg: { fontSize: 24, lineHeight: 30, fontWeight: "700" as const },
  headlineMd: { fontSize: 20, lineHeight: 26, fontWeight: "700" as const },
  titleLg: { fontSize: 18, lineHeight: 24, fontWeight: "600" as const },
  titleMd: { fontSize: 16, lineHeight: 22, fontWeight: "600" as const },
  bodyLg: { fontSize: 15, lineHeight: 22 },
  bodyMd: { fontSize: 14, lineHeight: 20 },
  bodySm: { fontSize: 12, lineHeight: 16, fontWeight: "500" as const },
  labelLg: { fontSize: 14, lineHeight: 20, fontWeight: "600" as const },
  labelMd: { fontSize: 12, lineHeight: 16, fontWeight: "600" as const },
  labelSm: { fontSize: 11, lineHeight: 14, fontWeight: "600" as const },
  monoLg: { fontSize: 18, lineHeight: 24, fontWeight: "700" as const },
  monoSm: { fontSize: 12, lineHeight: 16, fontWeight: "600" as const },
} as const;

export const fontFamily = {
  display: "PlusJakartaSans_700",
  body: "Inter_400Regular",
  bodyMedium: "Inter_500Medium",
  bodySemibold: "Inter_600SemiBold",
  mono: "SourceCodePro_600SemiBold",
} as const;
