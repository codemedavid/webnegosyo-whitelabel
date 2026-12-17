import React, { useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, Alert, ActivityIndicator } from "react-native";
import { router } from "expo-router";

import { Card } from "../Card";
import { Icon } from "../Icon";
import { colors, typography, spacing, radius } from "../../theme/colors";
import { formatPeso } from "../../lib/format";
import { categoryHref, newProductHref, productHref } from "../../lib/navigation";
import { withReturnTo } from "../../lib/return-to";
import {
  categoryBranchStates,
  describeCategoryBranch,
  type CategoryBranchState,
  type NamedBranch,
} from "../../lib/product-branches";
import type { OutletMenuIndex } from "../../lib/outlet-menu-overrides";

interface ContentsProduct {
  id: string;
  name: string;
  price: number;
  is_available: boolean;
}

interface CategoryContentsCardProps {
  categoryName: string;
  categoryId: string;
  products: readonly ContentsProduct[];
  isLoading: boolean;
}

/**
 * What is in this section, one tap from editing any of it or adding to it.
 * The category editor used to end at its icon, and "what's in here?" was a
 * trip back to Products and a filter.
 */
export function CategoryContentsCard({
  categoryName,
  categoryId,
  products,
  isLoading,
}: CategoryContentsCardProps) {
  return (
    <Card style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Products in {categoryName || "this category"}</Text>
        <Text style={styles.count}>{isLoading ? "" : products.length}</Text>
      </View>
      {isLoading ? <ActivityIndicator color={colors.textSecondary} style={styles.loading} /> : null}
      {!isLoading && products.length === 0 ? (
        <Text style={styles.empty}>Nothing here yet.</Text>
      ) : null}
      {products.map((product) => (
        <TouchableOpacity
          key={product.id}
          style={styles.productRow}
          onPress={() => router.push(withReturnTo(productHref(product.id), categoryHref(categoryId)) as never)}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={`Edit ${product.name}`}
        >
          <Text style={styles.productName} numberOfLines={1}>
            {product.name}
          </Text>
          {!product.is_available ? <Text style={styles.soldOut}>Sold out</Text> : null}
          <Text style={styles.productPrice}>{formatPeso(product.price)}</Text>
          <Icon name="chevron" size={14} color={colors.textTertiary} />
        </TouchableOpacity>
      ))}
      <TouchableOpacity
        style={styles.addRow}
        onPress={() => router.push(withReturnTo(newProductHref({ categoryId }), categoryHref(categoryId)) as never)}
        accessibilityRole="button"
        accessibilityLabel={`Add a product to ${categoryName}`}
      >
        <Icon name="plus" size={16} color={colors.textPrimary} />
        <Text style={styles.addText}>Add a product here</Text>
      </TouchableOpacity>
    </Card>
  );
}

interface CategoryBranchesCardProps {
  categoryName: string;
  productIds: readonly string[];
  branches: readonly NamedBranch[];
  index: OutletMenuIndex;
  /** Put every product of the category on (true) or off one branch's menu. */
  onApply: (outletId: string, isListed: boolean) => Promise<void>;
  disabled?: boolean;
}

/**
 * The whole section at each branch: "sells all 12 / 3 of 12 / none", and one
 * button to make it all or none. It changes the dishes in it NOW (each keeps
 * its own branch price), so the confirmation says how many, and the footnote
 * says what happens to dishes added later.
 */
export function CategoryBranchesCard({
  categoryName,
  productIds,
  branches,
  index,
  onApply,
  disabled,
}: CategoryBranchesCardProps) {
  const [busyOutlet, setBusyOutlet] = useState<string | null>(null);
  const states = categoryBranchStates(productIds, branches, index);
  const name = categoryName || "this category";

  const confirm = (state: CategoryBranchState, isListed: boolean) => {
    const changing = isListed ? state.total - state.listedCount : state.listedCount;
    const what = changing === 1 ? "1 product" : `${changing} products`;
    Alert.alert(
      isListed ? `Sell ${name} at ${state.name}?` : `Stop selling ${name} at ${state.name}?`,
      isListed
        ? `${what} will go back on ${state.name}’s menu.`
        : `${what} will come off ${state.name}’s menu. Customers there won’t see them; other branches are not changed. Prices you set for ${state.name} are kept.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: isListed ? "Sell them" : "Stop selling",
          style: isListed ? "default" : "destructive",
          onPress: async () => {
            setBusyOutlet(state.outletId);
            try {
              await onApply(state.outletId, isListed);
            } finally {
              setBusyOutlet(null);
            }
          },
        },
      ],
    );
  };

  return (
    <Card style={styles.card}>
      <Text style={styles.title}>Where it’s sold</Text>
      {states.map((state) => {
        const isBusy = busyOutlet === state.outletId;
        return (
          <View key={state.outletId} style={styles.branchRow}>
            <View style={styles.branchText}>
              <Text style={styles.branchName}>{state.name}</Text>
              <Text
                style={[styles.branchMeta, state.coverage === "none" && styles.branchMetaOff]}
              >
                {describeCategoryBranch(state)}
              </Text>
            </View>
            {isBusy ? (
              <ActivityIndicator color={colors.textSecondary} />
            ) : state.total === 0 ? null : (
              <View style={styles.branchActions}>
                {state.coverage !== "all" ? (
                  <ActionChip
                    label={state.coverage === "none" ? "Sell here" : "Sell all"}
                    onPress={() => confirm(state, true)}
                    disabled={disabled || busyOutlet !== null}
                  />
                ) : null}
                {state.coverage !== "none" ? (
                  <ActionChip
                    label={state.coverage === "all" ? "Stop here" : "Stop all"}
                    tone="danger"
                    onPress={() => confirm(state, false)}
                    disabled={disabled || busyOutlet !== null}
                  />
                ) : null}
              </View>
            )}
          </View>
        );
      })}
      <Text style={styles.footnote}>
        Products you add to this category later are sold at every branch unless you untick one
        in the product.
      </Text>
    </Card>
  );
}

function ActionChip({
  label,
  onPress,
  disabled,
  tone,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: "danger";
}) {
  return (
    <TouchableOpacity
      style={[styles.chip, tone === "danger" && styles.chipDanger, disabled && styles.disabled]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text style={[styles.chipText, tone === "danger" && styles.chipTextDanger]}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: spacing.lg },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  title: { ...typography.eyebrow, color: colors.textSecondary, marginBottom: spacing.xs },
  count: { ...typography.caption, color: colors.textSecondary, fontWeight: "700" },
  loading: { marginVertical: spacing.md },
  empty: { ...typography.caption, color: colors.textSecondary, paddingVertical: spacing.sm },
  productRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: 46,
    borderBottomWidth: 1,
    borderBottomColor: colors.separator,
  },
  productName: { flex: 1, ...typography.body, color: colors.textPrimary },
  productPrice: { ...typography.caption, color: colors.textSecondary, fontWeight: "600" },
  soldOut: {
    ...typography.small,
    color: colors.danger,
    fontWeight: "700",
    backgroundColor: colors.dangerLight,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.full,
    overflow: "hidden",
  },
  addRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 48 },
  addText: { ...typography.body, color: colors.textPrimary, fontWeight: "700" },
  branchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: 56,
    borderBottomWidth: 1,
    borderBottomColor: colors.separator,
  },
  branchText: { flex: 1 },
  branchName: { ...typography.body, color: colors.textPrimary, fontWeight: "600" },
  branchMeta: { ...typography.small, color: colors.textSecondary, marginTop: 2 },
  branchMetaOff: { color: colors.danger },
  branchActions: { flexDirection: "row", gap: spacing.xs },
  chip: {
    minHeight: 34,
    paddingHorizontal: spacing.md,
    justifyContent: "center",
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.separator,
    backgroundColor: colors.card,
  },
  chipDanger: { borderColor: colors.dangerLight, backgroundColor: colors.dangerLight },
  chipText: { ...typography.caption, color: colors.textPrimary, fontWeight: "700" },
  chipTextDanger: { color: colors.danger },
  disabled: { opacity: 0.5 },
  footnote: { ...typography.small, color: colors.textSecondary, marginTop: spacing.sm },
});
