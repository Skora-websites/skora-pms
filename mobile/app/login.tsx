/**
 * Sign-in. Talks to POST /api/mobile/session — the same rules as the web
 * login (rate limits, collapsed credential errors, single active session),
 * JSON transport. On success the session cookie is persisted and the user
 * lands on their role's home.
 */
import { useState } from "react";
import { KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Screen, PrimaryButton } from "../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../src/theme";
import { login } from "../src/auth";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const res = await login(email.trim(), password);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    // The service decides where a role lands; the app only distinguishes
    // doctor from everyone else for navigation.
    if (res.user.role === "doctor") router.replace("/doctor");
    else router.replace("/(patient)");
  };

  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <View style={{ flex: 1, justifyContent: "center", padding: S.xl }}>
          <View style={{ alignItems: "center", marginBottom: 32 }}>
            <View style={{ width: 64, height: 64, borderRadius: R.xl, backgroundColor: C.primary, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="medical" size={32} color={C.onPrimary} />
            </View>
            <Text style={[T.displayLg, { color: C.onSurface, fontFamily: F.display, marginTop: S.lg }]}>MedSwift</Text>
            <Text style={[T.bodyMd, { color: C.onSurfaceVariant, marginTop: 4 }]}>Sign in to continue</Text>
          </View>

          <Text style={[T.labelMd, { color: C.onSurfaceVariant, marginBottom: 6 }]}>EMAIL</Text>
          <TextInput
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            placeholder="you@example.com"
            placeholderTextColor={C.outline}
            style={styles.input}
          />
          <Text style={[T.labelMd, { color: C.onSurfaceVariant, marginTop: S.lg, marginBottom: 6 }]}>PASSWORD</Text>
          <TextInput
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            placeholder="••••••••"
            placeholderTextColor={C.outline}
            style={styles.input}
          />

          {error ? (
            <Text style={[T.bodySm, { color: C.error, marginTop: S.md, textAlign: "center" }]}>{error}</Text>
          ) : null}

          <PrimaryButton label={busy ? "Signing in…" : "Sign in"} icon="log-in" onPress={submit} disabled={busy || !email || !password} style={{ marginTop: S.xl }} />
          <Text style={[T.bodySm, { color: C.outline, textAlign: "center", marginTop: S.lg }]}>
            Emergency dispatch is available in this app only — sign in to enable it.
          </Text>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  input: {
    borderWidth: 1,
    borderColor: C.outlineVariant,
    borderRadius: R.default,
    backgroundColor: C.cardBg,
    paddingHorizontal: S.md,
    paddingVertical: 12,
    fontSize: 15,
    color: C.onSurface,
  },
});
