import React from "react";
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from "react-native";

import { Icon } from "../Icon";
import { colors, typography, spacing, radius, shadow } from "../../theme/colors";

interface EditorSaveBarProps {
  /** Something to save (always true for a new item). */
  isDirty: boolean;
  /** Just saved: the bar shows a short confirmation instead of hiding. */
  justSaved: boolean;
  isSaving: boolean;
  message: string;
  hasProblems: boolean;
  saveLabel: string;
  onSave: () => void;
  /** "Save & add another" — new items only. */
  onSaveAndAdd?: () => void;
  /** Throw the edits away — existing items only. */
  onDiscard?: () => void;
}

/**
 * The editor's one save control, pinned above the tab bar.
 *
 * Hidden while nothing changed, so an editor opened just to look at a dish
 * doesn't shout "Save"; dark and unmissable the moment something did; and a
 * short "Saved" after, in place of the alert that used to bounce the merchant
 * back to the list.
 */
export function EditorSaveBar({
  isDirty,
  justSaved,
  isSaving,
  message,
  hasProblems,
  saveLabel,
  onSave,
  onSaveAndAdd,
  onDiscard,
}: EditorSaveBarProps) {
  if (!isDirty && !isSaving) {
    if (!justSaved) return null;
    return (
      <View style={[styles.bar, styles.savedBar]} accessibilityLiveRegion="polite">
        <Icon name="check" size={18} color={colors.success} />
        <Text style={styles.savedText}>Saved</Text>
      </View>
    );
  }

  return (
    <View style={styles.bar}>
      <Text
        style={[styles.message, hasProblems && styles.messageProblem]}
        numberOfLines={1}
        accessibilityLiveRegion="polite"
      >
        {message}
      </Text>
      <View style={styles.actions}>
        {onDiscard ? (
          <TouchableOpacity
            style={styles.secondary}
            onPress={onDiscard}
            disabled={isSaving}
            accessibilityRole="button"
            accessibilityLabel="Discard changes"
          >
            <Text style={styles.secondaryText}>Discard</Text>
          </TouchableOpacity>
        ) : null}
        {onSaveAndAdd ? (
          <TouchableOpacity
            style={styles.secondary}
            onPress={onSaveAndAdd}
            disabled={isSaving}
            accessibilityRole="button"
            accessibilityLabel="Save and add another"
          >
            <Text style={styles.secondaryText}>Save & add another</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          style={[styles.primary, isSaving && styles.busy]}
          onPress={onSave}
          disabled={isSaving}
          accessibilityRole="button"
          accessibilityLabel={saveLabel}
          accessibilityState={{ busy: isSaving }}
        >
          {isSaving ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <Text style={styles.primaryText}>{saveLabel}</Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: "absolute",
    left: spacing.md,
    right: spacing.md,
    bottom: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.primary,
    ...shadow.md,
  },
  savedBar: {
    backgroundColor: colors.card,
    justifyContent: "center",
    paddingVertical: spacing.md,
  },
  savedText: { ...typography.body, color: colors.success, fontWeight: "700" },
  message: { flex: 1, ...typography.caption, color: colors.heroInkMuted, fontWeight: "600" },
  messageProblem: { color: colors.heroInkNegative },
  actions: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  secondary: {
    minHeight: 40,
    paddingHorizontal: spacing.md,
    justifyContent: "center",
    borderRadius: radius.full,
  },
  secondaryText: { ...typography.caption, color: colors.textOnDark, fontWeight: "700" },
  primary: {
    minHeight: 40,
    minWidth: 76,
    paddingHorizontal: spacing.lg,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: radius.full,
    backgroundColor: colors.card,
  },
  busy: { opacity: 0.8 },
  primaryText: { ...typography.body, color: colors.primary, fontWeight: "800" },
});
