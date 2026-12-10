import React, { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";
import * as Linking from "expo-linking";
import { useRouter } from "expo-router";
import { completeSignIn } from "../src/lib/auth";
import { useLektTheme } from "../src/lib/theme";

/** lekt://auth#token=… can reach the router instead of the auth tab (Android, cold start).
 *  Finish sign-in from the URL and go back to the Library. */
export default function AuthRedirect() {
  const router = useRouter();
  const url = Linking.useURL();
  const { colors } = useLektTheme();

  useEffect(() => {
    let done = false;
    const finish = async (u: string | null) => {
      if (done) return;
      done = true;
      if (u) await completeSignIn(u);
      router.replace("/(tabs)/library");
    };
    if (url) void finish(url);
    else {
      const t = setTimeout(() => void Linking.getInitialURL().then(finish), 300);
      return () => clearTimeout(t);
    }
  }, [url, router]);

  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bgCanvas }}>
      <ActivityIndicator color={colors.accentSignal} />
    </View>
  );
}
