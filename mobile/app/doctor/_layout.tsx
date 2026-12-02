import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors as C } from "../../src/theme";
import { tabBarStyle, tabLabelStyle } from "../../src/components";

const icon = (name: keyof typeof Ionicons.glyphMap) =>
  ({ focused }: { focused: boolean }) => (
    <Ionicons name={name} size={22} color={focused ? C.primary : C.outline} />
  );

export default function DoctorTabsLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarStyle, tabBarActiveTintColor: C.primary, tabBarInactiveTintColor: C.outline, tabBarLabelStyle: tabLabelStyle }}>
      <Tabs.Screen name="index" options={{ title: "Home", tabBarIcon: icon("home") }} />
      <Tabs.Screen name="earnings" options={{ title: "SOS Trip", tabBarIcon: icon("pulse") }} />
      <Tabs.Screen name="profile" options={{ title: "Wallet", tabBarIcon: icon("wallet") }} />
      {/* Stack-only screens stay out of the tab bar */}
      <Tabs.Screen name="alert" options={{ href: null }} />
      <Tabs.Screen name="navigation" options={{ href: null }} />
      <Tabs.Screen name="emr" options={{ href: null }} />
    </Tabs>
  );
}
