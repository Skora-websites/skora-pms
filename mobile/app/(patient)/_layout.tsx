import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors as C } from "../../src/theme";
import { tabBarStyle, tabLabelStyle } from "../../src/components";

const icon = (name: keyof typeof Ionicons.glyphMap) =>
  ({ focused }: { focused: boolean }) => (
    <Ionicons name={name} size={22} color={focused ? C.primary : C.outline} />
  );

export default function PatientTabsLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarStyle, tabBarActiveTintColor: C.primary, tabBarInactiveTintColor: C.outline, tabBarLabelStyle: tabLabelStyle }}>
      <Tabs.Screen name="index" options={{ title: "Home", tabBarIcon: icon("home") }} />
      <Tabs.Screen name="book" options={{ title: "Book", tabBarIcon: icon("calendar") }} />
      <Tabs.Screen name="vault" options={{ title: "Vault", tabBarIcon: icon("folder") }} />
      <Tabs.Screen name="profile" options={{ title: "Profile", tabBarIcon: icon("person") }} />
    </Tabs>
  );
}
