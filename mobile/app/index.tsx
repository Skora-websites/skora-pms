/**
 * Session-aware gateway. Restores any persisted session, resolves the live
 * identity from GET /api/mobile/session, and routes by role — doctors to the
 * dispatch stack, everyone else to the patient tabs. No session → sign-in.
 */
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Screen, PrimaryButton } from "../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../src/theme";
import { restoreSession, whoAmI, type SessionUser } from "../src/auth";

export default function RoleGateway() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    (async () => {
      await restoreSession();
      const me = await whoAmI();
      if (me) {
        setUser(me);
        // Live session — straight to the role's home.
        router.replace(me.role === "doctor" ? "/doctor" : "/(patient)");
        return;
      }
      setChecked(true);
    })();
  }, []);

  return (
    <Screen style={{ justifyContent: "center", padding: S.xl }}>
      <View style={{ alignItems: "center", marginBottom: 40 }}>
        <View style={{ width: 64, height: 64, borderRadius: R.xl, backgroundColor: C.primary, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="medical" size={32} color={C.onPrimary} />
        </View>
        <Text style={[T.displayLg, { color: C.onSurface, fontFamily: F.display, marginTop: S.lg }]}>MedSwift</Text>
        <Text style={[T.bodyMd, { color: C.onSurfaceVariant, marginTop: 4 }]}>
          Emergency dispatch & clinic care
        </Text>
      </View>

      {!checked ? (
        <ActivityIndicator size="large" color={C.clinicalTeal} />
      ) : (
        <>
          <PrimaryButton label="Sign in" icon="log-in" onPress={() => router.push("/login")} />
          {user ? (
            <Pressable onPress={() => router.replace(user.role === "doctor" ? "/doctor" : "/(patient)")}>
              <Text style={[T.bodySm, { color: C.clinicalTeal, textAlign: "center", marginTop: S.md, fontFamily: F.bodySemibold }]}>
                Continue as {user.name}
              </Text>
            </Pressable>
          ) : null}
          <Text style={[T.bodySm, { color: C.outline, textAlign: "center", marginTop: S.xl }]}>
            Emergency dispatch is available in the native app only.
          </Text>
        </>
      )}
    </Screen>
  );
}
