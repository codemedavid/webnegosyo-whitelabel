import React, { useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, TextInput } from "react-native";

import { Card } from "../Card";
import { Icon } from "../Icon";
import { Button } from "../Button";
import { colors, typography, spacing, radius } from "../../theme/colors";
import { formatPeso } from "../../lib/format";
import {
  customerPriceAt,
  describeBranchDraft,
  isEveryBranchTicked,
  setBranchPriceText,
  tapAllBranches,
  tapBranch,
  type NamedBranch,
  type ProductBranchDraft,
} from "../../lib/product-branches";
import type { OutletMenuOverrideRow, OverridableMenuItem } from "../../lib/outlet-menu-overrides";

/** The dish as the price hint needs it (store price + store sale). */
type PricedDish = OverridableMenuItem;

export interface BranchSaveProblem {
  message: string;
  /** Retry the branch part of the save (the dish itself is saved). */
  onRetry: () => void;
  isRetrying: boolean;
}

interface WhereSoldCardProps {
  branches: readonly NamedBranch[];
  draft: ProductBranchDraft;
  onChange: (draft: ProductBranchDraft) => void;
  errors: Record<string, string>;
  dish: PricedDish;
  /** The dish's stored rows (for what a branch charges today). */
  currentRow: (outletId: string) => OutletMenuOverrideRow | null;
  /** The last save wrote the dish but not its branches. */
  problem?: BranchSaveProblem | null;
  disabled?: boolean;
}

/**
 * "Where it's sold" for a store-wide account.
 *
 * One checklist with an "All branches" row on top, the way people already
 * pick recipients: everything ticked is the default and the common case, and
 * unticking one branch is all "only some branches" takes. A branch price is
 * one tap further ("Set a price here"), so the list stays short for the owner
 * who only wants to choose branches.
 */
export function WhereSoldCard({
  branches,
  draft,
  onChange,
  errors,
  dish,
  currentRow,
  problem,
  disabled,
}: WhereSoldCardProps) {
  // Branches whose price field the owner opened; one with a price is always open.
  const [openPrices, setOpenPrices] = useState<Record<string, boolean>>({});
  const isAll = isEveryBranchTicked(draft, branches);

  return (
    <Card style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Where it’s sold</Text>
        <Text style={styles.summary}>{describeBranchDraft(draft, branches)}</Text>
      </View>

      <CheckRow
        label="All branches"
        checked={isAll}
        disabled={disabled}
        onPress={() => onChange(tapAllBranches(draft, branches))}
        isMaster
      />

      {branches.map((branch) => {
        const pick = draft.picks[branch.id] ?? { listed: true, priceText: "" };
        const checked = draft.reach === "all" || pick.listed;
        const showPrice = checked && (openPrices[branch.id] || pick.priceText.trim() !== "");
        const priceError = errors[`price:${branch.id}`];
        const pays = customerPriceAt(dish, currentRow(branch.id), pick.priceText);
        const typed = pick.priceText.trim();

        return (
          <View key={branch.id} style={styles.branchBlock}>
            <CheckRow
              label={branch.name}
              checked={checked}
              disabled={disabled}
              onPress={() => onChange(tapBranch(draft, branches, branch.id))}
              trailing={
                checked && !showPrice ? (
                  <TouchableOpacity
                    onPress={() => setOpenPrices((prev) => ({ ...prev, [branch.id]: true }))}
                    disabled={disabled}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessibilityRole="button"
                    accessibilityLabel={`Set a different price at ${branch.name}`}
                  >
                    <Text style={styles.priceLink}>{formatPeso(pays)}</Text>
                  </TouchableOpacity>
                ) : null
              }
            />
            {showPrice ? (
              <View style={styles.priceBox}>
                <Text style={styles.priceLabel}>Price at {branch.name}</Text>
                <TextInput
                  style={[styles.priceInput, priceError ? styles.inputError : null]}
                  value={pick.priceText}
                  onChangeText={(text) => onChange(setBranchPriceText(draft, branch.id, text))}
                  keyboardType="decimal-pad"
                  placeholder={`${dish.price} (store price)`}
                  placeholderTextColor={colors.textTertiary}
                  editable={!disabled}
                  accessibilityLabel={`Price at ${branch.name}`}
                />
                {priceError ? (
                  <Text style={styles.errorText}>{priceError}</Text>
                ) : (
                  <Text style={styles.hint}>
                    {typed === ""
                      ? "Blank = the store price."
                      : `Customers pay ${formatPeso(pays)} here.`}
                  </Text>
                )}
              </View>
            ) : null}
          </View>
        );
      })}

      {errors.branches ? <Text style={styles.errorText}>{errors.branches}</Text> : null}

      {problem ? (
        <View style={styles.problem}>
          <Icon name="warning" size={18} color={colors.danger} />
          <View style={styles.problemText}>
            <Text style={styles.problemTitle}>The dish is saved, but not where it’s sold</Text>
            <Text style={styles.problemBody}>
              {problem.message} Until this is saved it may be on every branch’s menu.
            </Text>
            <Button
              label="Try again"
              size="sm"
              tone="danger"
              onPress={problem.onRetry}
              isLoading={problem.isRetrying}
              style={styles.retry}
            />
          </View>
        </View>
      ) : (
        <Text style={styles.footnote}>Branches you add later will sell it too.</Text>
      )}
    </Card>
  );
}

interface LockedWhereSoldCardProps {
  myBranchName: string;
  /** New dish: the branch account's choice. Existing dish: null (read-only). */
  onlyMine: boolean | null;
  onChange?: (onlyMine: boolean) => void;
  /** Existing dish: the store-wide summary line. */
  summary?: string | null;
  problem?: BranchSaveProblem | null;
  disabled?: boolean;
}

/**
 * "Where it's sold" for an account locked to one branch. It may add a dish
 * "only for my branch" (the database function does the other branches for
 * it) but never chooses for branches it doesn't run.
 */
export function LockedWhereSoldCard({
  myBranchName,
  onlyMine,
  onChange,
  summary,
  problem,
  disabled,
}: LockedWhereSoldCardProps) {
  if (onlyMine === null) {
    return (
      <Card style={styles.card}>
        <Text style={styles.title}>Where it’s sold</Text>
        <Text style={styles.lockedBody}>
          {summary ?? "Sold at every branch."} The owner chooses which other branches sell it.
        </Text>
      </Card>
    );
  }

  return (
    <Card style={styles.card}>
      <Text style={styles.title}>Where it’s sold</Text>
      <CheckRow
        label={`Only ${myBranchName}`}
        checked={onlyMine}
        radio
        disabled={disabled}
        onPress={() => onChange?.(true)}
      />
      <CheckRow
        label="Every branch"
        checked={!onlyMine}
        radio
        disabled={disabled}
        onPress={() => onChange?.(false)}
      />
      {problem ? (
        <View style={styles.problem}>
          <Icon name="warning" size={18} color={colors.danger} />
          <View style={styles.problemText}>
            <Text style={styles.problemTitle}>The dish is saved, but it’s on every branch</Text>
            <Text style={styles.problemBody}>{problem.message}</Text>
            <Button
              label="Try again"
              size="sm"
              tone="danger"
              onPress={problem.onRetry}
              isLoading={problem.isRetrying}
              style={styles.retry}
            />
          </View>
        </View>
      ) : (
        <Text style={styles.footnote}>You can choose this only while adding the dish.</Text>
      )}
    </Card>
  );
}

interface CheckRowProps {
  label: string;
  checked: boolean;
  onPress: () => void;
  disabled?: boolean;
  isMaster?: boolean;
  radio?: boolean;
  trailing?: React.ReactNode;
}

function CheckRow({ label, checked, onPress, disabled, isMaster, radio, trailing }: CheckRowProps) {
  return (
    <View style={[styles.checkRow, isMaster && styles.masterRow]}>
      <TouchableOpacity
        style={styles.checkTap}
        onPress={onPress}
        disabled={disabled}
        activeOpacity={0.7}
        accessibilityRole={radio ? "radio" : "checkbox"}
        accessibilityState={{ checked, disabled }}
        accessibilityLabel={label}
      >
        <View
          style={[
            radio ? styles.radio : styles.box,
            checked && (radio ? styles.radioOn : styles.boxOn),
          ]}
        >
          {checked ? (
            radio ? (
              <View style={styles.radioDot} />
            ) : (
              <Icon name="check" size={14} color={colors.textOnDark} />
            )
          ) : null}
        </View>
        <Text style={[styles.checkLabel, isMaster && styles.masterLabel]} numberOfLines={1}>
          {label}
        </Text>
      </TouchableOpacity>
      {trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: spacing.lg },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
    marginBottom: spacing.xs,
  },
  title: { ...typography.eyebrow, color: colors.textSecondary },
  summary: { ...typography.caption, color: colors.textPrimary, fontWeight: "700" },
  checkRow: { flexDirection: "row", alignItems: "center", minHeight: 48, gap: spacing.sm },
  masterRow: { borderBottomWidth: 1, borderBottomColor: colors.separator },
  checkTap: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 48 },
  box: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.textTertiary,
    alignItems: "center",
    justifyContent: "center",
  },
  boxOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.textTertiary,
    alignItems: "center",
    justifyContent: "center",
  },
  radioOn: { borderColor: colors.primary },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  checkLabel: { ...typography.body, color: colors.textPrimary, flex: 1 },
  masterLabel: { fontWeight: "700" },
  branchBlock: {},
  priceLink: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
  priceBox: { marginLeft: 34, marginBottom: spacing.sm },
  priceLabel: { ...typography.small, color: colors.textSecondary, marginBottom: spacing.xs },
  priceInput: {
    borderWidth: 1,
    borderColor: colors.separator,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    ...typography.body,
    color: colors.textPrimary,
  },
  inputError: { borderColor: colors.danger },
  hint: { ...typography.small, color: colors.textSecondary, marginTop: spacing.xs },
  errorText: { ...typography.caption, color: colors.danger, marginTop: spacing.xs },
  footnote: { ...typography.small, color: colors.textSecondary, marginTop: spacing.sm },
  lockedBody: { ...typography.caption, color: colors.textSecondary, marginTop: spacing.xs },
  problem: {
    flexDirection: "row",
    gap: spacing.sm,
    marginTop: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerLight,
  },
  problemText: { flex: 1 },
  problemTitle: { ...typography.caption, color: colors.danger, fontWeight: "700" },
  problemBody: { ...typography.caption, color: colors.textPrimary, marginTop: 2 },
  retry: { alignSelf: "flex-start", marginTop: spacing.sm },
});
