import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Switch,
  Alert,
  Image,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { useLocalSearchParams, router } from "expo-router";
import { useIsFocused } from "@react-navigation/native";
import { FunctionReference } from "convex/server";
import { useAuthStore } from "../../../stores/auth-store";
import { useHasPermission } from "../../../lib/use-has-permission";
import { DEMO_READONLY_MESSAGE } from "../../../lib/demo";
import { useSafeQuery, useSafeMutation } from "../../../lib/hooks";
import {
  createProduct,
  updateProduct,
  deleteProduct,
  validateProductInput,
  calculateMargin,
  buildEditorFormState,
  type EditorFormState,
  type ProductInput,
} from "../../../lib/products";
import { createCategory, EMPTY_CATEGORY_INPUT } from "../../../lib/categories";
import {
  validateModifierGroups,
  serializeModifierGroups,
  type ModifierGroup,
} from "../../../lib/modifier-groups";
import {
  countProblems,
  duplicateEditorState,
  editorSnapshot,
  saveBarMessage,
} from "../../../lib/product-editor";
import {
  describeBranchDraft,
  desiredBranches,
  draftFromOverrides,
  isSameBranchDraft,
  validateBranchDraft,
  type DesiredBranch,
  type ProductBranchDraft,
} from "../../../lib/product-branches";
import {
  buildOutletMenuIndex,
  describeBranchSummary,
  findOutletMenuOverride,
  summarizeItemAcrossBranches,
} from "../../../lib/outlet-menu-overrides";
import { limitNewProductToMyBranch, saveProductBranches } from "../../../lib/branch-menu-service";
import { resolveBranchScope } from "../../../lib/branch-scope";
import { useOutlets } from "../../../lib/use-outlets";
import { ModifierGroupsEditor } from "../../../components/ModifierGroupsEditor";
import { GovEligibleSwitch } from "../../../components/menu/GovEligibleSwitch";
import { CategoryPickerSheet } from "../../../components/menu/CategoryPickerSheet";
import { EditorSaveBar } from "../../../components/menu/EditorSaveBar";
import {
  LockedWhereSoldCard,
  WhereSoldCard,
  type BranchSaveProblem,
} from "../../../components/menu/WhereSoldCard";
import { supabase } from "../../../lib/supabase";
import { uploadProductImage } from "../../../lib/product-image-upload";
import { notifyMenuRevalidate } from "../../../lib/menu-revalidate";
import {
  useBranchMenuOverrides,
  useCategories,
  useMenuCatalogCache,
} from "../../../lib/query/use-products";
import {
  NEW_PRODUCT_ID,
  PRODUCTS_HREF,
  newProductHref,
  productHref,
  recipeHref,
} from "../../../lib/navigation";
import { goTo } from "../../../lib/tab-navigation";
import { parseReturnTo, withReturnTo } from "../../../lib/return-to";
import { pickProductImage } from "../../../lib/image-picker";
import { colors, typography, spacing, radius, shadow } from "../../../theme/colors";
import { Card } from "../../../components/Card";
import { BackHeader } from "../../../components/BackHeader";
import { IconButton } from "../../../components/IconButton";
import { Icon } from "../../../components/Icon";
import { CategoryIcon } from "../../../components/CategoryIcon";
import { LoadingState } from "../../../components/LoadingState";
import { formatPeso } from "../../../lib/format";

const getCostRef = "productCosts:getCost" as unknown as FunctionReference<"query">;
const setCostRef = "productCosts:setCost" as unknown as FunctionReference<"mutation">;

/** How long the bar says "Saved" after a save. */
const SAVED_FLASH_MS = 2500;

interface CostRecord {
  costPrice: number;
}

/** The branch part of a save that did not land, kept until it does. */
interface PendingBranchSave {
  menuItemId: string;
  /** Store-wide account: the branches it chose. Branch account: "only mine". */
  desired: readonly DesiredBranch[] | "only-mine";
  message: string;
}

type Snapshot = { form: string; branches: ProductBranchDraft | null; onlyMine: boolean };

/**
 * The product editor.
 *
 * Plan: docs/plans/2026-11-15-app-menu-editing-and-branches.md (A + B).
 *
 * The order is the order a merchant thinks in: what it is and what it costs,
 * which section, WHERE it's sold, then the rarer settings. One save bar does
 * everything — the dish and its branches — and stays hidden until something
 * changed. The screen is a persistent tab screen that never unmounts, so all
 * state is (re)derived from the route params and `sessionKey`.
 */
export default function ProductEditorScreen() {
  const params = useLocalSearchParams<{
    productId: string;
    categoryId?: string;
    copyFrom?: string;
    returnTo?: string;
  }>();
  const productId = params.productId;
  // The tab navigator's Back goes HOME (lib/return-to.ts), so the editor
  // leaves to the screen that opened it, else to Products. Every hop inside the
  // editor (save, add another, duplicate) carries it along.
  const returnTo = parseReturnTo(params.returnTo);
  const backHref = returnTo ?? PRODUCTS_HREF;
  // Typed routes don't know a query string; the path is still the editor's.
  const within = (href: `/(main)/product/${string}`) =>
    withReturnTo(href, returnTo) as `/(main)/product/${string}`;
  const isNew = productId === NEW_PRODUCT_ID;
  const presetCategoryId = isNew ? (params.categoryId ?? "") : "";
  const copyFrom = isNew ? (params.copyFrom ?? "") : "";

  const tenantId = useAuthStore((s) => s.tenantId);
  const tenantSlug = useAuthStore((s) => s.tenantSlug);
  const accountOutletId = useAuthStore((s) => s.outletId);
  const accountOutletName = useAuthStore((s) => s.outletName);
  const isOwner = useAuthStore((s) => s.isOwner);
  const isSuperadmin = useAuthStore((s) => s.isSuperadmin);
  const isDemo = useAuthStore((s) => s.isDemo);
  // What a dish costs to make, and its margin, belong to `costs` — not to
  // everyone who may edit the menu.
  const canSeeCosts = useHasPermission("costs");
  const isFocused = useIsFocused();

  const accountScope = resolveBranchScope({ outletId: accountOutletId, isOwner, isSuperadmin, isDemo });
  const lockedOutletId = accountScope.kind === "branch" ? accountScope.outletId : null;

  const { outlets, isLoading: outletsLoading } = useOutlets();
  const overridesResource = useBranchMenuOverrides(tenantId);
  const categoriesResource = useCategories(tenantId);
  const categories = categoriesResource.data ?? [];
  const isMultiBranch = outlets.length >= 2;
  const myBranchName =
    outlets.find((outlet) => outlet.id === lockedOutletId)?.name ?? accountOutletName ?? "my branch";

  // Bumped by Discard and "Save & add another" to start the form over.
  const [sessionKey, setSessionKey] = useState(0);
  const loadKey = `${productId}|${copyFrom}|${presetCategoryId}|${sessionKey}`;

  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<ProductInput>(() => buildEditorFormState(null).form);
  const [priceText, setPriceText] = useState("");
  const [discountedPriceText, setDiscountedPriceText] = useState("");
  const [modifierGroups, setModifierGroups] = useState<ModifierGroup[]>([]);
  const [branchDraft, setBranchDraft] = useState<ProductBranchDraft | null>(null);
  const [branchKey, setBranchKey] = useState<string | null>(null);
  const [onlyMine, setOnlyMine] = useState(true);
  const [baseline, setBaseline] = useState<Snapshot | null>(null);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [modifierErrors, setModifierErrors] = useState<Record<string, string>>({});
  const [branchErrors, setBranchErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isPickingCategory, setIsPickingCategory] = useState(false);
  const [pendingBranches, setPendingBranches] = useState<PendingBranchSave | null>(null);
  const [isRetryingBranches, setIsRetryingBranches] = useState(false);
  const [costText, setCostText] = useState("");
  const [isSavingCost, setIsSavingCost] = useState(false);

  const isLoading = loadedKey !== loadKey;

  const { data: costRecord } = useSafeQuery<CostRecord | null>(
    getCostRef,
    !isNew && canSeeCosts ? { menuItemId: productId } : "skip"
  );
  const setCost = useSafeMutation(setCostRef);
  // Every write here is read by the product list, the branch menu, the
  // register and the analytics screen from the shared cache; one invalidation
  // after each is what shows them the change without a manual reload.
  const { invalidate: invalidateMenuCatalog } = useMenuCatalogCache();

  const formSnapshot = editorSnapshot({ form, priceText, discountedPriceText, modifierGroups });

  // ── Load the dish (or a copy of one, or a blank form) ────────────────────
  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    (async () => {
      const sourceId = isNew ? copyFrom || null : productId;
      let state: EditorFormState = buildEditorFormState(null);
      let error: string | null = null;
      if (sourceId) {
        const { data, error: readError } = await supabase
          .from("menu_items")
          .select("*")
          .eq("id", sourceId)
          .eq("tenant_id", tenantId)
          .maybeSingle();
        if (readError || !data) {
          error = readError ? "Could not load this product. Go back and try again." : "This product no longer exists.";
        } else {
          state = buildEditorFormState(data);
          if (isNew) state = duplicateEditorState(state);
        }
      }
      if (isNew && presetCategoryId) state = { ...state, form: { ...state.form, category_id: presetCategoryId } };
      if (cancelled) return;

      setForm(state.form);
      setPriceText(state.priceText);
      setDiscountedPriceText(state.discountedPriceText);
      setModifierGroups(state.modifierGroups);
      setErrors({});
      setModifierErrors({});
      setBranchErrors({});
      setLoadError(error);
      setOnlyMine(true);
      setBranchKey(null);
      setBaseline({
        form: editorSnapshot({
          form: state.form,
          priceText: state.priceText,
          discountedPriceText: state.discountedPriceText,
          modifierGroups: state.modifierGroups,
        }),
        branches: null,
        onlyMine: true,
      });
      setLoadedKey(loadKey);
    })();
    return () => {
      cancelled = true;
    };
    // loadKey folds every input that starts the form over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, loadKey]);

  // ── The branch draft, once branches and their rows are known ─────────────
  const overrideIndex = useMemo(
    () => buildOutletMenuIndex(overridesResource.data ?? []),
    [overridesResource.data],
  );
  const branchSourceId = isNew ? copyFrom || null : productId;
  const canPlanBranches =
    !isLoading && !outletsLoading && overridesResource.data !== undefined && isMultiBranch;
  if (canPlanBranches && branchKey !== loadKey && lockedOutletId === null) {
    const draft = draftFromOverrides(branchSourceId, outlets, overrideIndex);
    setBranchDraft(draft);
    setBranchKey(loadKey);
    setBaseline((prev) => (prev ? { ...prev, branches: draft } : prev));
  }

  const isBranchDirty =
    lockedOutletId === null &&
    branchDraft !== null &&
    baseline?.branches != null &&
    !isSameBranchDraft(branchDraft, baseline.branches, outlets);
  const isDirty =
    !isLoading &&
    baseline !== null &&
    (isNew || formSnapshot !== baseline.form || isBranchDirty);

  // "Saved" fades on its own; any new edit replaces it with the save bar.
  useEffect(() => {
    if (!justSaved) return undefined;
    const timer = setTimeout(() => setJustSaved(false), SAVED_FLASH_MS);
    return () => clearTimeout(timer);
  }, [justSaved]);

  useEffect(() => {
    if (costRecord) setCostText(String(costRecord.costPrice));
  }, [costRecord]);

  const margin = useMemo(() => {
    const cost = parseFloat(costText);
    return calculateMargin(form.price, isNaN(cost) ? null : cost);
  }, [form.price, costText]);

  const updateField = <K extends keyof ProductInput>(key: K, value: ProductInput[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const blockedByDemo = (): boolean => {
    if (!useAuthStore.getState().isDemo) return false;
    Alert.alert("Demo mode", DEMO_READONLY_MESSAGE);
    return true;
  };

  // ── Leaving ───────────────────────────────────────────────────────────────
  const hasUnsavedEdits = isDirty && (!isNew || formSnapshot !== baseline?.form);
  const exit = () => goTo(router, backHref as typeof PRODUCTS_HREF);
  const leave = () => {
    if (!hasUnsavedEdits) {
      exit();
      return;
    }
    Alert.alert("Discard changes?", "Your edits to this product haven't been saved.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: exit },
    ]);
  };
  // Android's hardware back takes the same way out, and asks too, or it would
  // throw the edits away silently (and land on Home).
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  useEffect(() => {
    if (!isFocused) return undefined;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      leaveRef.current();
      return true;
    });
    return () => listener.remove();
  }, [isFocused]);

  const discard = () => {
    Alert.alert("Discard changes?", "The product goes back to how it was last saved.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: () => setSessionKey((k) => k + 1) },
    ]);
  };

  // ── Photo ─────────────────────────────────────────────────────────────────
  const handlePickImage = async () => {
    if (blockedByDemo()) return;
    const outcome = await pickProductImage();
    if (outcome.status === "unavailable") {
      Alert.alert(
        "Photo picker unavailable",
        "Update to the latest app build to add product photos."
      );
      return;
    }
    if (outcome.status === "permission-denied") {
      Alert.alert("Permission needed", "Allow photo access to add a product image.");
      return;
    }
    if (outcome.status === "canceled") return;

    setIsUploadingImage(true);
    try {
      const upload = await uploadProductImage(outcome.image);
      updateField("image_url", upload.url);
    } catch {
      Alert.alert("Upload failed", "Could not upload the image. Please try again.");
    } finally {
      setIsUploadingImage(false);
    }
  };

  // ── Category made from the picker ─────────────────────────────────────────
  const createCategoryNamed = async (name: string): Promise<string> => {
    if (!tenantId || blockedByDemo()) throw new Error("blocked");
    const created = await createCategory(tenantId, { ...EMPTY_CATEGORY_INPUT, name });
    await invalidateMenuCatalog(tenantId);
    if (tenantSlug) void notifyMenuRevalidate(tenantId, tenantSlug);
    return created.id;
  };

  // ── Saving ────────────────────────────────────────────────────────────────
  /** The branch part of a save. Returns the problem, or null when it landed. */
  const saveBranches = async (
    menuItemId: string,
    desired: PendingBranchSave["desired"],
  ): Promise<PendingBranchSave | null> => {
    if (!tenantId) return null;
    try {
      if (desired === "only-mine") await limitNewProductToMyBranch(menuItemId);
      else await saveProductBranches(tenantId, menuItemId, desired);
      return null;
    } catch (error) {
      return {
        menuItemId,
        desired,
        message: error instanceof Error ? error.message : "Could not save the branches.",
      };
    }
  };

  const publish = () => {
    if (!tenantId) return;
    void invalidateMenuCatalog(tenantId);
    if (tenantSlug) void notifyMenuRevalidate(tenantId, tenantSlug);
  };

  const handleSave = async (andAddAnother = false) => {
    if (blockedByDemo() || !tenantId || isSaving) return;

    const price = parseFloat(priceText);
    const discountedPrice = discountedPriceText.trim() ? parseFloat(discountedPriceText) : null;
    const candidate: ProductInput = {
      ...form,
      price: isNaN(price) ? 0 : price,
      discounted_price: discountedPrice !== null && !isNaN(discountedPrice) ? discountedPrice : null,
      modifier_groups: serializeModifierGroups(modifierGroups),
    };

    const validation = validateProductInput(candidate);
    const modifierValidation = validateModifierGroups(modifierGroups);
    const branchValidation =
      isMultiBranch && lockedOutletId === null && branchDraft
        ? validateBranchDraft(branchDraft, outlets)
        : {};
    setErrors(validation.errors);
    setModifierErrors(modifierValidation.errors);
    setBranchErrors(branchValidation);
    if (!validation.valid || !modifierValidation.valid || Object.keys(branchValidation).length > 0) {
      return;
    }

    setIsSaving(true);
    try {
      const saved = isNew
        ? await createProduct(tenantId, candidate)
        : await updateProduct(productId, tenantId, candidate);

      // The branches: a store-wide account writes them when they changed (or
      // for a new dish limited to some); a branch account only "only mine",
      // only for a new dish.
      let branchDesired: PendingBranchSave["desired"] | null = null;
      if (isMultiBranch && lockedOutletId === null && branchDraft && (isNew || isBranchDirty)) {
        branchDesired = desiredBranches(branchDraft, outlets);
      } else if (isMultiBranch && lockedOutletId !== null && isNew && onlyMine) {
        branchDesired = "only-mine";
      }
      const problem = branchDesired ? await saveBranches(saved.id, branchDesired) : null;
      setPendingBranches(problem);
      // Awaited: the editor (and the list behind it) re-reads the branch rows
      // from this cache, and a dish opened before the refetch lands would show
      // "All branches" for a dish just limited to some.
      await invalidateMenuCatalog(tenantId);
      if (tenantSlug) void notifyMenuRevalidate(tenantId, tenantSlug);

      if (problem) {
        // The dish exists; open it so the retry has an id to work on. An edit
        // keeps its branch changes unsaved, so Save also retries them.
        if (isNew) goTo(router, within(productHref(saved.id)));
        else setBaseline((prev) => (prev ? { ...prev, form: formSnapshot } : prev));
        return;
      }

      if (andAddAnother) {
        const next = within(newProductHref({ categoryId: candidate.category_id }));
        // Already on "new" in this category: the route won't change, so start over here.
        if (isNew && presetCategoryId === candidate.category_id && !copyFrom) {
          setSessionKey((k) => k + 1);
        } else {
          goTo(router, next);
        }
        setJustSaved(true);
        return;
      }

      if (isNew) {
        // navigate, not replace: replacing into a route inside the tab
        // navigator renames its state key and remounts it, which crashes with
        // "Cannot read property 'stale' of undefined". See lib/tab-navigation.ts.
        goTo(router, within(productHref(saved.id)));
      } else {
        setBaseline({ form: formSnapshot, branches: branchDraft, onlyMine });
      }
      setJustSaved(true);
    } catch {
      Alert.alert("Error", "Could not save the product. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const retryBranches = async () => {
    if (!pendingBranches || isRetryingBranches) return;
    setIsRetryingBranches(true);
    const problem = await saveBranches(pendingBranches.menuItemId, pendingBranches.desired);
    if (tenantId) await invalidateMenuCatalog(tenantId);
    if (tenantId && tenantSlug) void notifyMenuRevalidate(tenantId, tenantSlug);
    setIsRetryingBranches(false);
    setPendingBranches(problem);
    if (!problem) {
      // Re-read the (now refetched) rows so the checklist shows what was saved.
      setBranchKey(null);
      setJustSaved(true);
    }
  };

  const handleDuplicate = () => {
    if (blockedByDemo()) return;
    if (hasUnsavedEdits) {
      Alert.alert("Save first?", "Save or discard your changes before making a copy.");
      return;
    }
    goTo(router, within(newProductHref({ copyFrom: productId })));
  };

  const handleDelete = () => {
    if (blockedByDemo()) return;
    Alert.alert("Delete product", "This cannot be undone. Delete this product?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          if (!tenantId) return;
          try {
            await deleteProduct(productId, tenantId);
            publish();
            exit();
          } catch {
            Alert.alert("Error", "Could not delete the product.");
          }
        },
      },
    ]);
  };

  const handleSaveCost = async () => {
    if (blockedByDemo()) return;
    const cost = parseFloat(costText);
    if (!Number.isFinite(cost) || cost < 0) {
      Alert.alert("Invalid cost", "Enter a valid cost price (a number ≥ 0).");
      return;
    }
    setIsSavingCost(true);
    try {
      await setCost({ menuItemId: productId, costPrice: cost });
      if (tenantId) void invalidateMenuCatalog(tenantId);
      Alert.alert("Saved", "Cost price saved.");
    } catch {
      Alert.alert("Error", "Could not save the cost price.");
    } finally {
      setIsSavingCost(false);
    }
  };

  const currentRow = useCallback(
    (outletId: string) =>
      branchSourceId && !isNew ? findOutletMenuOverride(overrideIndex, outletId, branchSourceId) : null,
    [overrideIndex, branchSourceId, isNew],
  );

  if (isLoading) {
    return <LoadingState fullScreen message={isNew ? "Opening…" : "Loading product..."} />;
  }

  const selectedCategory = categories.find((category) => category.id === form.category_id);
  const problemCount = countProblems(errors, modifierErrors, branchErrors);
  const parsedPrice = parseFloat(priceText);
  const dishForPrices = {
    id: branchSourceId ?? "new",
    price: Number.isFinite(parsedPrice) ? parsedPrice : form.price,
    discounted_price: discountedPriceText.trim() ? parseFloat(discountedPriceText) || null : null,
    is_available: form.is_available,
  };
  const branchProblem: BranchSaveProblem | null =
    pendingBranches && pendingBranches.menuItemId === (isNew ? "" : productId)
      ? { message: pendingBranches.message, onRetry: retryBranches, isRetrying: isRetryingBranches }
      : null;
  const lockedSummary =
    !isNew && lockedOutletId !== null
      ? describeBranchSummary(summarizeItemAcrossBranches(dishForPrices, outlets, overrideIndex))?.detail ?? null
      : null;

  return (
    <View style={styles.screen}>
      <BackHeader
        title={isNew ? (copyFrom ? "Copy of a product" : "New product") : "Edit product"}
        subtitle={!isNew && branchDraft && isMultiBranch ? describeBranchDraft(branchDraft, outlets) : undefined}
        onBack={leave}
        actions={
          !isNew ? (
            <IconButton icon="duplicate" label="Duplicate product" onPress={handleDuplicate} />
          ) : undefined
        }
      />

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {loadError ? <Text style={styles.loadError}>{loadError}</Text> : null}
          {isNew && copyFrom ? (
            <View style={styles.note}>
              <Icon name="info" size={16} color={colors.info} />
              <Text style={styles.noteText}>
                A copy of the dish, its photo and its choices. Ingredients and cost aren’t copied.
              </Text>
            </View>
          ) : null}

          {/* What it is and what it costs */}
          <Card style={styles.card}>
            <View style={styles.basicsRow}>
              <TouchableOpacity
                style={styles.photo}
                onPress={handlePickImage}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={form.image_url ? "Change photo" : "Add photo"}
              >
                {form.image_url ? (
                  <Image
                    source={{ uri: form.image_url }}
                    style={styles.photoImage}
                    accessibilityLabel={form.name ? `${form.name} photo` : "Product photo"}
                  />
                ) : (
                  <View style={styles.photoEmpty}>
                    <Icon name="photo" size={22} color={colors.textSecondary} />
                    <Text style={styles.photoText}>{isUploadingImage ? "Uploading…" : "Photo"}</Text>
                  </View>
                )}
              </TouchableOpacity>
              <View style={styles.basicsFields}>
                <Text style={styles.label}>Name</Text>
                <TextInput
                  style={[styles.input, errors.name ? styles.inputError : null]}
                  value={form.name}
                  onChangeText={(v) => updateField("name", v)}
                  placeholder="e.g. Iced Latte"
                  placeholderTextColor={colors.textTertiary}
                  accessibilityLabel="Product name"
                />
              </View>
            </View>
            {errors.name && <Text style={styles.errorText}>{errors.name}</Text>}

            <View style={styles.row}>
              <View style={styles.rowItem}>
                <Text style={styles.label}>Price (₱)</Text>
                <TextInput
                  style={[styles.input, errors.price ? styles.inputError : null]}
                  value={priceText}
                  onChangeText={setPriceText}
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                  placeholderTextColor={colors.textTertiary}
                  accessibilityLabel="Price"
                />
                {errors.price && <Text style={styles.errorText}>{errors.price}</Text>}
              </View>
              <View style={styles.rowItem}>
                <Text style={styles.label}>Sale price</Text>
                <TextInput
                  style={[styles.input, errors.discounted_price ? styles.inputError : null]}
                  value={discountedPriceText}
                  onChangeText={setDiscountedPriceText}
                  keyboardType="decimal-pad"
                  placeholder="Optional"
                  placeholderTextColor={colors.textTertiary}
                  accessibilityLabel="Sale price"
                />
                {errors.discounted_price && (
                  <Text style={styles.errorText}>{errors.discounted_price}</Text>
                )}
              </View>
            </View>

            <Text style={styles.label}>Category</Text>
            <TouchableOpacity
              style={[styles.pickerRow, errors.category_id ? styles.inputError : null]}
              onPress={() => setIsPickingCategory(true)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={
                selectedCategory ? `Category: ${selectedCategory.name}. Change` : "Choose a category"
              }
            >
              {selectedCategory ? (
                <CategoryIcon
                  icon={selectedCategory.icon}
                  color={selectedCategory.icon_color}
                  size={18}
                  fallback="placeholder"
                />
              ) : null}
              <Text
                style={[styles.pickerText, !selectedCategory && styles.pickerPlaceholder]}
                numberOfLines={1}
              >
                {selectedCategory?.name ?? "Choose a category"}
              </Text>
              <Icon name="chevron" size={16} color={colors.textSecondary} />
            </TouchableOpacity>
            {errors.category_id && <Text style={styles.errorText}>{errors.category_id}</Text>}

            <Text style={styles.label}>Description</Text>
            <TextInput
              style={[styles.input, styles.multiline, errors.description ? styles.inputError : null]}
              value={form.description}
              onChangeText={(v) => updateField("description", v)}
              placeholder="Optional — a short line customers see"
              placeholderTextColor={colors.textTertiary}
              multiline
              accessibilityLabel="Description"
            />
            {errors.description && <Text style={styles.errorText}>{errors.description}</Text>}
          </Card>

          {/* Where it's sold */}
          {isMultiBranch && lockedOutletId === null && branchDraft ? (
            <WhereSoldCard
              branches={outlets}
              draft={branchDraft}
              onChange={(next) => {
                setBranchDraft(next);
                if (Object.keys(branchErrors).length > 0) setBranchErrors({});
              }}
              errors={branchErrors}
              dish={dishForPrices}
              currentRow={currentRow}
              problem={branchProblem}
              disabled={isSaving}
            />
          ) : null}
          {isMultiBranch && lockedOutletId !== null ? (
            <LockedWhereSoldCard
              myBranchName={myBranchName}
              onlyMine={isNew ? onlyMine : null}
              onChange={setOnlyMine}
              summary={lockedSummary}
              problem={branchProblem}
              disabled={isSaving}
            />
          ) : null}

          {/* On the menu */}
          <Card style={styles.card}>
            <View style={styles.switchRow}>
              <View style={styles.switchText}>
                <Text style={styles.switchLabel}>Available to order</Text>
                <Text style={styles.hint}>Off = sold out everywhere until you switch it back</Text>
              </View>
              <Switch
                value={form.is_available}
                onValueChange={(v) => updateField("is_available", v)}
                trackColor={{ false: colors.separator, true: colors.success }}
                accessibilityLabel="Available to order"
              />
            </View>
            <View style={styles.switchRow}>
              <View style={styles.switchText}>
                <Text style={styles.switchLabel}>Featured</Text>
                <Text style={styles.hint}>Shown first on your online menu</Text>
              </View>
              <Switch
                value={form.is_featured}
                onValueChange={(v) => updateField("is_featured", v)}
                trackColor={{ false: colors.separator, true: colors.primary }}
                accessibilityLabel="Featured"
              />
            </View>
            <GovEligibleSwitch
              subject="item"
              value={form.gov_discount_eligible}
              onChange={(v) => updateField("gov_discount_eligible", v)}
            />
          </Card>

          <Card title="Sizes, choices & add-ons" style={styles.card}>
            <ModifierGroupsEditor
              groups={modifierGroups}
              errors={modifierErrors}
              onChange={setModifierGroups}
              disabled={isSaving}
            />
          </Card>

          {!isNew && (
            <Card title="Ingredients (Recipe)" style={styles.card}>
              <Text style={styles.hint}>
                Wire this product to inventory so each sale deducts stock automatically.
              </Text>
              <TouchableOpacity
                style={styles.secondaryButton}
                onPress={() => router.push(recipeHref(productId as string))}
              >
                <Text style={styles.secondaryButtonText}>Edit Ingredients</Text>
              </TouchableOpacity>
            </Card>
          )}

          {canSeeCosts && !isNew && (
            <Card title="Cost & Profit" style={styles.card}>
              <Text style={styles.label}>Cost Price (₱)</Text>
              <TextInput
                style={styles.input}
                value={costText}
                onChangeText={setCostText}
                keyboardType="decimal-pad"
                placeholder="What this item costs to make"
                placeholderTextColor={colors.textTertiary}
              />
              {margin && (
                <View style={styles.marginSummary}>
                  <Text style={styles.hint}>
                    Profit: {formatPeso(margin.profit)}
                    {margin.marginPercent !== null ? ` · ${margin.marginPercent.toFixed(1)}% margin` : ""}
                  </Text>
                </View>
              )}
              <TouchableOpacity
                style={[styles.secondaryButton, isSavingCost && { opacity: 0.6 }]}
                onPress={handleSaveCost}
                disabled={isSavingCost}
              >
                <Text style={styles.secondaryButtonText}>
                  {isSavingCost ? "Saving..." : "Save Cost"}
                </Text>
              </TouchableOpacity>
            </Card>
          )}

          {!isNew && (
            <TouchableOpacity style={styles.deleteButton} onPress={handleDelete}>
              <Text style={styles.deleteButtonText}>Delete product</Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      <EditorSaveBar
        isDirty={isDirty}
        justSaved={justSaved}
        isSaving={isSaving}
        hasProblems={problemCount > 0}
        message={saveBarMessage({ isNew, problemCount })}
        saveLabel={isNew ? "Save" : "Save changes"}
        onSave={() => void handleSave(false)}
        onSaveAndAdd={isNew ? () => void handleSave(true) : undefined}
        onDiscard={!isNew ? discard : undefined}
      />

      <CategoryPickerSheet
        visible={isPickingCategory}
        categories={categories}
        selectedId={form.category_id}
        onSelect={(id) => updateField("category_id", id)}
        onClose={() => setIsPickingCategory(false)}
        onCreate={lockedOutletId === null ? createCategoryNamed : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  // Room under the last card for the floating save bar.
  content: { padding: spacing.xl, paddingTop: 0, paddingBottom: 120 },
  loadError: { ...typography.caption, color: colors.danger, marginBottom: spacing.md },
  note: {
    flexDirection: "row",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.infoLight,
    marginBottom: spacing.lg,
  },
  noteText: { flex: 1, ...typography.caption, color: colors.textPrimary },
  card: { marginBottom: spacing.lg, ...shadow.sm },
  basicsRow: { flexDirection: "row", gap: spacing.md, alignItems: "flex-end" },
  basicsFields: { flex: 1 },
  photo: {
    width: 84,
    height: 84,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.separator,
    borderStyle: "dashed",
    overflow: "hidden",
  },
  photoImage: { width: "100%", height: "100%" },
  photoEmpty: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2 },
  photoText: { ...typography.small, color: colors.textSecondary, fontWeight: "600" },
  label: { ...typography.eyebrow, color: colors.textSecondary, marginTop: spacing.md, marginBottom: spacing.xs },
  input: {
    borderWidth: 1,
    borderColor: colors.separator,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontSize: 15,
    color: colors.textPrimary,
  },
  inputError: { borderColor: colors.danger },
  multiline: { minHeight: 72, textAlignVertical: "top" },
  errorText: { ...typography.small, color: colors.danger, marginTop: spacing.xs },
  row: { flexDirection: "row", gap: spacing.md },
  rowItem: { flex: 1 },
  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.separator,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
  },
  pickerText: { flex: 1, ...typography.body, color: colors.textPrimary, fontWeight: "600" },
  pickerPlaceholder: { color: colors.textTertiary, fontWeight: "400" },
  switchRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  switchText: { flex: 1 },
  switchLabel: { ...typography.body, color: colors.textPrimary, fontWeight: "600" },
  hint: { ...typography.caption, color: colors.textSecondary },
  marginSummary: { marginTop: spacing.sm },
  secondaryButton: {
    marginTop: spacing.md,
    backgroundColor: colors.primaryLight,
    borderRadius: radius.full,
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  secondaryButtonText: { ...typography.body, color: colors.primary, fontWeight: "700" },
  deleteButton: { alignItems: "center", paddingVertical: spacing.lg },
  deleteButtonText: { ...typography.body, color: colors.danger, fontWeight: "600" },
});
