import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { requestPasswordReset } from "../../lib/password-reset";
import { colors, typography, radius, spacing, shadow } from "../../theme/colors";

/**
 * Ask for a password reset email. The link opens the store's web page, where
 * the new password is chosen; then the person signs in here with it.
 */
export default function ForgotPasswordScreen() {
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(typeof params.email === "string" ? params.email : "");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const insets = useSafeAreaInsets();

  const handleSend = async () => {
    setError(null);
    setIsLoading(true);
    const outcome = await requestPasswordReset(email);
    setIsLoading(false);
    if (outcome.ok) setSentMessage(outcome.message);
    else setError(outcome.error);
  };

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <TouchableOpacity
        style={[styles.back, { top: insets.top + 8 }]}
        onPress={() => (router.canGoBack() ? router.back() : router.replace("/(auth)/login"))}
        accessibilityRole="button"
        accessibilityLabel="Back to sign in"
        hitSlop={12}
      >
        <Text style={styles.backText}>‹ Back</Text>
      </TouchableOpacity>
      <View style={styles.content}>
        <Text style={styles.title}>Reset your password</Text>
        <Text style={styles.subtitle}>
          {"Enter the email you sign in with. We'll email you a link to choose a new password."}
        </Text>

        {sentMessage ? (
          <View style={styles.notice} accessibilityLiveRegion="polite">
            <Text style={styles.noticeText}>{sentMessage}</Text>
            <TouchableOpacity style={styles.button} onPress={() => router.replace("/(auth)/login")} activeOpacity={0.8}>
              <Text style={styles.buttonText}>Back to sign in</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.form}>
            <View style={styles.inputGroup}>
              <Text style={styles.label}>Email</Text>
              <TextInput
                style={styles.input}
                placeholder="you@example.com"
                placeholderTextColor={colors.textTertiary}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                textContentType="username"
                returnKeyType="send"
                onSubmitEditing={() => void handleSend()}
                autoFocus
              />
            </View>
            {error && (
              <Text style={styles.errorText} accessibilityLiveRegion="polite">
                {error}
              </Text>
            )}
            <TouchableOpacity
              style={[styles.button, isLoading && styles.buttonDisabled]}
              onPress={() => void handleSend()}
              disabled={isLoading}
              activeOpacity={0.8}
            >
              {isLoading ? (
                <ActivityIndicator color={colors.textOnDark} />
              ) : (
                <Text style={styles.buttonText}>Email me a reset link</Text>
              )}
            </TouchableOpacity>
          </View>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, justifyContent: "center", paddingHorizontal: 32 },
  back: { position: "absolute", left: 20, zIndex: 1, paddingVertical: 6 },
  backText: { ...typography.body, color: colors.textPrimary, fontWeight: "700" },
  title: { fontSize: 26, fontWeight: "800", color: colors.textPrimary, textAlign: "center" },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
    marginTop: spacing.sm,
    marginBottom: 32,
    textAlign: "center",
  },
  form: { gap: spacing.lg },
  inputGroup: { gap: spacing.xs },
  label: { ...typography.caption, color: colors.textSecondary, fontWeight: "600", marginLeft: spacing.xs },
  input: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 14,
    ...typography.body,
    color: colors.textPrimary,
    borderWidth: 1,
    borderColor: colors.separator,
  },
  errorText: { ...typography.caption, color: colors.danger, marginLeft: spacing.xs },
  notice: { gap: spacing.lg },
  noticeText: { ...typography.body, color: colors.textPrimary, textAlign: "center" },
  button: {
    backgroundColor: colors.primary,
    borderRadius: radius.full,
    paddingVertical: 16,
    alignItems: "center",
    ...shadow.sm,
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: colors.textOnDark, fontSize: 17, fontWeight: "800" },
});
