import React from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, type KeyboardTypeOptions } from "react-native";
import { colors, radius, spacing, typography } from "../../theme/colors";

interface FormFieldProps {
  label: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  hint?: string;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: "none" | "sentences" | "words";
  secureTextEntry?: boolean;
  multiline?: boolean;
  editable?: boolean;
}

/** A labelled text input, styled like the tenant editor's fields. */
export function FormField({
  label,
  value,
  onChange,
  placeholder,
  hint,
  keyboardType,
  autoCapitalize = "sentences",
  secureTextEntry,
  multiline,
  editable = true,
}: FormFieldProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={[styles.input, multiline && styles.multiline, !editable && styles.disabled]}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.textTertiary}
        keyboardType={keyboardType ?? "default"}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        secureTextEntry={secureTextEntry}
        multiline={multiline}
        editable={editable}
        accessibilityLabel={label}
      />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

interface FormButtonProps {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** primary: ink fill. secondary: outlined. danger: red tint. */
  variant?: "primary" | "secondary" | "danger";
  compact?: boolean;
}

export function FormButton({ label, onPress, disabled, variant = "primary", compact }: FormButtonProps) {
  return (
    <TouchableOpacity
      style={[
        styles.button,
        compact && styles.buttonCompact,
        variant === "secondary" && styles.buttonSecondary,
        variant === "danger" && styles.buttonDanger,
        disabled && styles.disabled,
      ]}
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
    >
      <Text
        style={[
          styles.buttonText,
          compact && styles.buttonTextCompact,
          variant === "secondary" && styles.buttonTextSecondary,
          variant === "danger" && styles.buttonTextDanger,
        ]}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

/** A form's refusal, shown above its button. */
export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return <Text style={styles.error}>{message}</Text>;
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs },
  label: { ...typography.caption, color: colors.textSecondary, fontWeight: "600" },
  input: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 12,
    ...typography.body,
    color: colors.textPrimary,
    borderWidth: 1,
    borderColor: colors.separator,
  },
  multiline: { minHeight: 76, textAlignVertical: "top" },
  hint: { ...typography.small, color: colors.textMuted },
  error: { ...typography.caption, color: colors.danger },
  button: {
    backgroundColor: colors.primary,
    borderRadius: radius.full,
    paddingVertical: 14,
    paddingHorizontal: spacing.lg,
    alignItems: "center",
  },
  buttonCompact: { paddingVertical: spacing.sm },
  buttonSecondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.separator },
  buttonDanger: { backgroundColor: colors.dangerLight },
  buttonText: { color: colors.textOnDark, fontSize: 15, fontWeight: "700" },
  buttonTextCompact: { fontSize: 14 },
  buttonTextSecondary: { color: colors.textPrimary },
  buttonTextDanger: { color: colors.danger },
  disabled: { opacity: 0.5 },
});
