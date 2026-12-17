import React, { useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from "react-native";

import { Modal } from "../Modal";
import { Icon } from "../Icon";
import { CategoryIcon } from "../CategoryIcon";
import { colors, typography, spacing, radius } from "../../theme/colors";
import type { Category } from "../../lib/products";

/** Past this many categories the sheet offers a search box. */
const SEARCH_FROM = 7;

interface CategoryPickerSheetProps {
  visible: boolean;
  categories: readonly Category[];
  selectedId: string;
  onSelect: (categoryId: string) => void;
  onClose: () => void;
  /**
   * Create a category by name and resolve with its id; the sheet selects it.
   * Absent = the "New category" row is not offered.
   */
  onCreate?: (name: string) => Promise<string>;
}

/**
 * Choosing a dish's category.
 *
 * It used to be a sideways row of pills: fine for five sections, hopeless for
 * the stores that have dozens (one has 99). A list reads top to bottom, can be
 * searched, and can make the missing category right here — the dish being
 * typed is never abandoned to go and create a section first.
 */
export function CategoryPickerSheet({
  visible,
  categories,
  selectedId,
  onSelect,
  onClose,
  onCreate,
}: CategoryPickerSheetProps) {
  const [query, setQuery] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const visibleCategories = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter((category) => category.name.toLowerCase().includes(q));
  }, [categories, query]);

  const close = () => {
    setQuery("");
    setIsAdding(false);
    setNewName("");
    setCreateError(null);
    onClose();
  };

  const pick = (categoryId: string) => {
    onSelect(categoryId);
    close();
  };

  const startAdding = () => {
    setIsAdding(true);
    // A search that found nothing is usually the name the merchant wants.
    if (!newName && query.trim()) setNewName(query.trim());
  };

  const create = async () => {
    if (!onCreate) return;
    const name = newName.trim();
    if (name.length < 2) {
      setCreateError("Give it a name of at least 2 letters.");
      return;
    }
    setIsCreating(true);
    setCreateError(null);
    try {
      const id = await onCreate(name);
      pick(id);
    } catch {
      setCreateError("Could not add this category. Please try again.");
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <TouchableOpacity
          style={styles.backdropFill}
          onPress={close}
          activeOpacity={1}
          accessibilityRole="button"
          accessibilityLabel="Close category list"
        />
        <View style={styles.sheet}>
          <View style={styles.grabber} />
          <View style={styles.headerRow}>
            <Text style={styles.title}>Category</Text>
            <TouchableOpacity
              onPress={close}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <Icon name="close" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {categories.length >= SEARCH_FROM ? (
            <View style={styles.searchBox}>
              <Icon name="search" size={16} color={colors.textSecondary} />
              <TextInput
                style={styles.searchInput}
                value={query}
                onChangeText={setQuery}
                placeholder="Search categories"
                placeholderTextColor={colors.textTertiary}
                autoCorrect={false}
                accessibilityLabel="Search categories"
              />
            </View>
          ) : null}

          <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
            {visibleCategories.map((category) => {
              const isSelected = category.id === selectedId;
              return (
                <TouchableOpacity
                  key={category.id}
                  style={[styles.row, isSelected && styles.rowSelected]}
                  onPress={() => pick(category.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={category.name}
                >
                  <View style={styles.iconWell}>
                    <CategoryIcon
                      icon={category.icon}
                      color={category.icon_color}
                      size={18}
                      fallback="placeholder"
                    />
                  </View>
                  <View style={styles.rowText}>
                    <Text style={styles.rowName} numberOfLines={1}>
                      {category.name}
                    </Text>
                    {!category.is_active ? (
                      <Text style={styles.rowHint}>Hidden from the menu</Text>
                    ) : null}
                  </View>
                  {isSelected ? <Icon name="check" size={18} color={colors.success} /> : null}
                </TouchableOpacity>
              );
            })}
            {visibleCategories.length === 0 ? (
              <Text style={styles.empty}>No category called “{query.trim()}” yet.</Text>
            ) : null}
          </ScrollView>

          {onCreate ? (
            isAdding ? (
              <View style={styles.addBox}>
                <TextInput
                  style={styles.addInput}
                  value={newName}
                  onChangeText={setNewName}
                  placeholder="e.g. Rice meals"
                  placeholderTextColor={colors.textTertiary}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={create}
                  accessibilityLabel="New category name"
                />
                <TouchableOpacity
                  style={[styles.addButton, isCreating && styles.disabled]}
                  onPress={create}
                  disabled={isCreating}
                  accessibilityRole="button"
                  accessibilityLabel="Add category"
                >
                  {isCreating ? (
                    <ActivityIndicator color={colors.textOnDark} />
                  ) : (
                    <Text style={styles.addButtonText}>Add</Text>
                  )}
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.newRow}
                onPress={startAdding}
                accessibilityRole="button"
                accessibilityLabel="New category"
              >
                <Icon name="plus" size={18} color={colors.textPrimary} />
                <Text style={styles.newRowText}>New category</Text>
              </TouchableOpacity>
            )
          ) : null}
          {createError ? <Text style={styles.error}>{createError}</Text> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: colors.scrim },
  backdropFill: { flex: 1 },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.xxl,
    maxHeight: "80%",
  },
  grabber: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.separator,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: spacing.md,
  },
  title: { ...typography.heading, color: colors.textPrimary },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    height: 42,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSubtle,
    marginBottom: spacing.sm,
  },
  searchInput: { flex: 1, ...typography.body, color: colors.textPrimary, padding: 0 },
  list: { flexGrow: 0 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    minHeight: 52,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
  },
  rowSelected: { backgroundColor: colors.successLight },
  iconWell: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  rowText: { flex: 1 },
  rowName: { ...typography.body, color: colors.textPrimary, fontWeight: "600" },
  rowHint: { ...typography.small, color: colors.textSecondary, marginTop: 1 },
  empty: { ...typography.caption, color: colors.textSecondary, paddingVertical: spacing.lg },
  newRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: 48,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.separator,
  },
  newRowText: { ...typography.body, color: colors.textPrimary, fontWeight: "700" },
  addBox: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.md },
  addInput: {
    flex: 1,
    height: 46,
    borderWidth: 1,
    borderColor: colors.separator,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    ...typography.body,
    color: colors.textPrimary,
  },
  addButton: {
    height: 46,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  addButtonText: { ...typography.body, color: colors.textOnDark, fontWeight: "700" },
  disabled: { opacity: 0.6 },
  error: { ...typography.caption, color: colors.danger, marginTop: spacing.sm },
});
