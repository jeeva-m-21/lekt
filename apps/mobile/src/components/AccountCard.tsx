import React, { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { LogIn } from "lucide-react-native";
import { signInWithGoogle, signOut, useSession } from "../lib/auth";
import { useLektTheme } from "../lib/theme";

const ERRORS: Record<string, string> = {
  cancel: "",
  dismiss: "",
  browser_unavailable: "Couldn't open the browser. Try again.",
  google_exchange_failed: "Google sign-in failed. Try again in a moment.",
  google_identity_rejected: "Google didn't confirm this account. Try another one.",
  invalid_token: "Sign-in didn't complete. Try again.",
};

/** Library-tab account row: Google sign-in syncs likes, saves and streams with the web app. */
export function AccountCard() {
  const { colors } = useLektTheme();
  const { user } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const onSignIn = async () => {
    setBusy(true);
    setError("");
    const res = await signInWithGoogle();
    setBusy(false);
    if (!res.ok) setError(ERRORS[res.error] ?? "Sign-in didn't complete. Try again.");
  };

  if (user) {
    return (
      <View style={[styles.card, { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }]}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.name, { color: colors.textPrimary }]} numberOfLines={1}>
            {user.name || user.email}
          </Text>
          {user.email ? (
            <Text style={[styles.sub, { color: colors.textMuted }]} numberOfLines={1}>
              {user.email}
            </Text>
          ) : null}
        </View>
        <Pressable onPress={() => void signOut()} hitSlop={8}>
          <Text style={[styles.link, { color: colors.textSecondary }]}>Sign out</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={[styles.card, styles.column, { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }]}>
      <Text style={[styles.sub, { color: colors.textMuted }]}>
        Sign in to keep your likes, saves and streams in sync with the web app.
      </Text>
      <Pressable
        onPress={() => void onSignIn()}
        disabled={busy}
        style={[styles.button, { borderColor: colors.borderStrong, backgroundColor: colors.bgElevated }]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={colors.accentSignal} />
        ) : (
          <LogIn size={15} color={colors.accentSignal} />
        )}
        <Text style={[styles.buttonText, { color: colors.textPrimary }]}>Continue with Google</Text>
      </Pressable>
      {error ? <Text style={[styles.error, { color: colors.accentSignal }]}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginBottom: 18,
  },
  column: { flexDirection: "column", alignItems: "stretch", gap: 10 },
  name: { fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 14 },
  sub: { fontFamily: "PlusJakartaSans_400Regular", fontSize: 12.5, lineHeight: 18 },
  link: { fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 12.5 },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
  },
  buttonText: { fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 13.5 },
  error: { fontFamily: "PlusJakartaSans_400Regular", fontSize: 12 },
});
