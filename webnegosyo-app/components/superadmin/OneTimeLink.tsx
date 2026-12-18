import React, { useState } from "react";
import { View, Text, StyleSheet, Share, Alert } from "react-native";
import { colors, radius, spacing, typography } from "../../theme/colors";
import { FormButton } from "./FormField";

interface OneTimeLinkProps {
  /** e.g. "Sign-up link ready". */
  title: string;
  link: string;
  /** The ready-to-send message; it contains the link. */
  message: string;
  /** One plain line under the link, e.g. how long it works. */
  note?: string;
  onDone: () => void;
  doneLabel?: string;
}

/**
 * A freshly made link, shown once: only its hash is stored, so closing this
 * loses it for good. The link and the message go to the phone's share sheet
 * and nowhere else (never to a log).
 */
export function OneTimeLink({ title, link, message, note, onDone, doneLabel = "Done" }: OneTimeLinkProps) {
  const [hasShared, setHasShared] = useState(false);

  const handleShare = async () => {
    try {
      const result = await Share.share({ message });
      // Android never reports a dismissal, so any answer there counts as sent.
      if (result.action !== Share.dismissedAction) setHasShared(true);
    } catch {
      Alert.alert("Could not open sharing", "Press and hold the link above to copy it.");
    }
  };

  const handleDone = () => {
    if (hasShared) {
      onDone();
      return;
    }
    Alert.alert(
      "Close without sending?",
      "This link is shown only once. After you close it, you will need to make a new one.",
      [
        { text: "Keep it open", style: "cancel" },
        { text: "Close", style: "destructive", onPress: onDone },
      ],
    );
  };

  return (
    <View style={styles.card}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.warning}>Send it now. It is shown only this once.</Text>
      <Text style={styles.link} selectable>
        {link}
      </Text>
      {note ? <Text style={styles.note}>{note}</Text> : null}
      <View style={styles.row}>
        <View style={styles.flex}>
          <FormButton label="Share" onPress={() => void handleShare()} compact />
        </View>
        <View style={styles.flex}>
          <FormButton label={doneLabel} onPress={handleDone} variant="secondary" compact />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.successLight,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.success,
  },
  title: { ...typography.heading, color: colors.textPrimary },
  warning: { ...typography.caption, color: colors.success, fontWeight: "700" },
  link: {
    ...typography.caption,
    color: colors.textPrimary,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  note: { ...typography.caption, color: colors.textMuted },
  row: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.xs },
  flex: { flex: 1 },
});
