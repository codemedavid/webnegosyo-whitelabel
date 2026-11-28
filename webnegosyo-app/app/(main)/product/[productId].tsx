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
} from "react-native";
import { useFocusEffect, useLocalSearchParams, router } from "expo-router";
import { FunctionReference } from "convex/server";
import { useAuthStore } from "../../../stores/auth-store";
import { useHasPermission } from "../../../lib/use-has-permission";
import { DEMO_READONLY_MESSAGE } from "../../../lib/demo";
import { useSafeQuery, useSafeMutation } from "../../../lib/hooks";
import {
  createProduct,
  updateProduct,
  deleteProduct,
  listCategories,
  validateProductInput,
  calculateMargin,
  buildEditorFormState,
  type ProductInput,
  type Category,
} from "../../../lib/products";
import {
  validateModifierGroups,
  serializeModifierGroups,
  type ModifierGroup,
} from "../../../lib/modifier-groups";
import { ModifierGroupsEditor } from "../../../components/ModifierGroupsEditor";
import { GovEligibleSwitch } from "../../../components/menu/GovEligibleSwitch";
import { supabase } from "../../../lib/supabase";
import { uploadProductImage } from "../../../lib/product-image-upload";
import { notifyMenuRevalidate } from "../../../lib/menu-revalidate";
import { useMenuCatalogCache } from "../../../lib/query/use-products";
import { productHref, recipeHref } from "../../../lib/navigation";
import { goTo } from "../../../lib/tab-navigation";
import { takeRecipeReturn } from "../../../lib/editor-return";
import { pickProductImage } from "../../../lib/image-picker";
import { colors, typography, spacing, radius, shadow } from "../../../theme/colors";
import { Card } from "../../../components/Card";
import { LoadingState } from "../../../components/LoadingState";
import { formatPeso } from "../../../lib/format";

const getCostRef = "productCosts:getCost" as unknown as FunctionReference<"query">;
const setCostRef = "productCosts:setCost" as unknown as FunctionReference<"mutation">;

interface CostRecord {
  costPrice: number;
}

const EMPTY_INPUT: ProductInput = {
  name: "",
  description: "",
  price: 0,
  discounted_price: null,
  image_url: "",
  category_id: "",
  is_available: true,
  is_featured: false,
};

export default function ProductEditorScreen() {
  const { productId } = useLocalSearchParams<{ productId: string }>();
  const isNew = productId === "new";
  const tenantId = useAuthStore((s) => s.tenantId);
  const tenantSlug = useAuthStore((s) => s.tenantSlug);
  // What a dish costs to make, and its margin, belong to `costs` — not to
  // everyone who may edit the menu.
  const canSeeCosts = useHasPermission("costs");

  const [categories, setCategories] = useState<Category[]>([]);
  const [isLoading, setIsLoading] = useState(!isNew);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState<ProductInput>(EMPTY_INPUT);
  const [priceText, setPriceText] = useState("");
  const [discountedPriceText, setDiscountedPriceText] = useState("");
  const [modifierGroups, setModifierGroups] = useState<ModifierGroup[]>([]);
  const [modifierErrors, setModifierErrors] = useState<Record<string, string>>({});
  const [costText, setCostText] = useState("");
  const [isSavingCost, setIsSavingCost] = useState(false);

  const { data: costRecord } = useSafeQuery<CostRecord | null>(
    getCostRef,
    !isNew && canSeeCosts ? { menuItemId: productId } : "skip"
  );
  const setCost = useSafeMutation(setCostRef);
  // Every write here is read by the product list, the branch menu, the
  // register and the analytics screen from the shared cache; one invalidation
  // after each is what shows them the change without a manual reload.
  const { invalidate: invalidateMenuCatalog } = useMenuCatalogCache();

  // The editor is a persistent tab screen that never unmounts, so it is reused
  // when the user goes Edit(A) → back → Add. Always derive state from
  // buildEditorFormState (null on the add path) so the previous product's data
  // can never leak into a fresh "New Product" form.
  // What the form loaded with, so a save writes only what the merchant changed
  // and never undoes a sold-out, price or name set elsewhere meanwhile (menu-03).
  const baselineRef = useRef<ProductInput | null>(null);
  const applyEditorState = (
    loaded: Parameters<typeof buildEditorFormState>[0]
  ) => {
    const state = buildEditorFormState(loaded);
    baselineRef.current = loaded
      ? { ...state.form, modifier_groups: serializeModifierGroups(state.modifierGroups) }
      : null;
    setForm(state.form);
    setPriceText(state.priceText);
    setDiscountedPriceText(state.discountedPriceText);
    setModifierGroups(state.modifierGroups);
    setErrors({});
    setModifierErrors({});
  };

  // The screen is a persistent tab that never unmounts, so it must reload the
  // dish every time it is shown, not only when the id changes: reopening the
  // same dish used to show last visit's half-typed edits and the sold-out state
  // from before (menu-03). The one exception is coming back from this dish's
  // own recipe screen, which must keep what the merchant is typing.
  const keepFormOnReturnRef = useRef(false);
  const loadedIdRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const latestCostRef = useRef<CostRecord | null | undefined>(undefined);
  latestCostRef.current = costRecord;

  useFocusEffect(
    useCallback(() => {
      // "Try again" bumps this to run the load once more while the screen stays focused.
      void reloadNonce;
      if (!tenantId) return;
      const isRecipeReturn = keepFormOnReturnRef.current && takeRecipeReturn(productId);
      keepFormOnReturnRef.current = false;
      if (isRecipeReturn && loadedIdRef.current === productId && !isNew) {
        // Back from this dish's own recipe screen: keep what is typed, but
        // re-read whether it is on sale (the status line), in the form AND the
        // baseline, so the save still never writes it.
        void (async () => {
          const { data } = await supabase
            .from("menu_items")
            .select("is_available")
            .eq("id", productId)
            .eq("tenant_id", tenantId)
            .maybeSingle();
          const isAvailable = (data as { is_available?: boolean } | null)?.is_available;
          if (typeof isAvailable !== "boolean") return;
          setForm((prev) => ({ ...prev, is_available: isAvailable }));
          if (baselineRef.current) baselineRef.current = { ...baselineRef.current, is_available: isAvailable };
        })();
        return;
      }
      const seq = ++loadSeqRef.current;
      // Every reload hides the form until the fresh row is in: a half-typed
      // form from the last visit must never be on screen, editable, meanwhile.
      setIsLoading(true);
      setLoadError(null);
      baselineRef.current = null;
      (async () => {
        try {
          const cats = await listCategories(tenantId);
          let loaded: Parameters<typeof buildEditorFormState>[0] = null;
          if (!isNew) {
            const { data, error } = await supabase
              .from("menu_items")
              .select("*")
              .eq("id", productId)
              .eq("tenant_id", tenantId)
              .single();
            // A failed read is not an empty dish: never open the blank form
            // over a real one (its save would overwrite the dish with blanks).
            if (error || !data) throw error ?? new Error("This dish could not be found.");
            loaded = data;
          }
          // A slower answer for the dish opened before must not overwrite this one.
          if (seq !== loadSeqRef.current) return;
          setCategories(cats);
          applyEditorState(loaded);
          // The cost belongs to THIS dish: start from its own saved cost, or blank (menu-02).
          const cost = latestCostRef.current;
          setCostText(!isNew && cost ? String(cost.costPrice) : "");
          loadedIdRef.current = productId;
          setIsLoading(false);
        } catch (error) {
          if (seq !== loadSeqRef.current) return;
          loadedIdRef.current = null;
          setLoadError(error instanceof Error && error.message ? error.message : "Check your connection and try again.");
          setIsLoading(false);
        }
      })();
    }, [tenantId, productId, isNew, reloadNonce])
  );

  // A dish without a saved cost must not keep the last dish's (menu-02).
  useEffect(() => {
    setCostText("");
  }, [productId]);

  useEffect(() => {
    if (costRecord) setCostText(String(costRecord.costPrice));
  }, [costRecord, productId]);

  const margin = useMemo(() => {
    const cost = parseFloat(costText);
    return calculateMargin(form.price, isNaN(cost) ? null : cost);
  }, [form.price, costText]);

  const updateField = <K extends keyof ProductInput>(key: K, value: ProductInput[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handlePickImage = async () => {
    if (useAuthStore.getState().isDemo) {
      Alert.alert("Demo mode", DEMO_READONLY_MESSAGE);
      return;
    }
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

  const handleSave = async () => {
    if (useAuthStore.getState().isDemo) {
      Alert.alert("Demo mode", DEMO_READONLY_MESSAGE);
      return;
    }
    if (!tenantId) return;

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
    if (!validation.valid || !modifierValidation.valid) {
      setErrors(validation.errors);
      setModifierErrors(modifierValidation.errors);
      return;
    }
    // Never save over a dish whose current row this form does not hold.
    if (!isNew && baselineRef.current === null) {
      Alert.alert("Not loaded yet", "Wait for the dish to load, then save again.");
      return;
    }
    setErrors({});
    setModifierErrors({});
    setIsSaving(true);
    try {
      if (isNew) {
        const created = await createProduct(tenantId, candidate);
        // navigate, not replace: replacing into a route inside the tab
        // navigator renames its state key and remounts it, which crashes with
        // "Cannot read property 'stale' of undefined". See lib/tab-navigation.ts.
        goTo(router, productHref(created.id));
      } else {
        await updateProduct(productId, tenantId, candidate, {
          baseline: baselineRef.current ?? undefined,
        });
      }
      void invalidateMenuCatalog(tenantId);
      if (tenantSlug) void notifyMenuRevalidate(tenantId, tenantSlug);
      Alert.alert("Saved", "Product saved successfully.");
      if (!isNew) router.back();
    } catch {
      Alert.alert("Error", "Could not save the product. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = () => {
    if (useAuthStore.getState().isDemo) {
      Alert.alert("Demo mode", DEMO_READONLY_MESSAGE);
      return;
    }
    Alert.alert("Delete product", "This cannot be undone. Delete this product?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          if (!tenantId) return;
          try {
            await deleteProduct(productId, tenantId);
            void invalidateMenuCatalog(tenantId);
            if (tenantSlug) void notifyMenuRevalidate(tenantId, tenantSlug);
            router.back();
          } catch {
            Alert.alert("Error", "Could not delete the product.");
          }
        },
      },
    ]);
  };

  const handleSaveCost = async () => {
    if (useAuthStore.getState().isDemo) {
      Alert.alert("Demo mode", DEMO_READONLY_MESSAGE);
      return;
    }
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

  if (isLoading) {
    return <LoadingState fullScreen message="Loading product..." />;
  }

  if (loadError) {
    return (
      <View style={[styles.screen, styles.content]}>
        <Text style={styles.title}>{"Couldn't load this dish"}</Text>
        <Text style={styles.availabilityHint}>{loadError}</Text>
        <TouchableOpacity
          style={styles.secondaryButton}
          accessibilityRole="button"
          onPress={() => setReloadNonce((n) => n + 1)}
        >
          <Text style={styles.secondaryButtonText}>Try again</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title}>{isNew ? "New Product" : "Edit Product"}</Text>

      <TouchableOpacity style={styles.imagePicker} onPress={handlePickImage} activeOpacity={0.8}>
        {form.image_url ? (
          <Image
            source={{ uri: form.image_url }}
            style={styles.image}
            accessibilityLabel={form.name ? `${form.name} photo` : "Product photo"}
          />
        ) : (
          <Text style={styles.imagePlaceholder}>{isUploadingImage ? "Uploading..." : "+ Add Photo"}</Text>
        )}
      </TouchableOpacity>

      <Card style={styles.card}>
        <Text style={styles.label}>Name</Text>
        <TextInput
          style={styles.input}
          value={form.name}
          onChangeText={(v) => updateField("name", v)}
          placeholder="e.g. Iced Latte"
          placeholderTextColor={colors.textTertiary}
        />
        {errors.name && <Text style={styles.errorText}>{errors.name}</Text>}

        <Text style={styles.label}>Description</Text>
        <TextInput
          style={[styles.input, styles.multiline]}
          value={form.description}
          onChangeText={(v) => updateField("description", v)}
          placeholder="Describe this item"
          placeholderTextColor={colors.textTertiary}
          multiline
        />
        {errors.description && <Text style={styles.errorText}>{errors.description}</Text>}

        <View style={styles.row}>
          <View style={styles.rowItem}>
            <Text style={styles.label}>Price (₱)</Text>
            <TextInput
              style={styles.input}
              value={priceText}
              onChangeText={setPriceText}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor={colors.textTertiary}
            />
            {errors.price && <Text style={styles.errorText}>{errors.price}</Text>}
          </View>
          <View style={styles.rowItem}>
            <Text style={styles.label}>Discounted Price</Text>
            <TextInput
              style={styles.input}
              value={discountedPriceText}
              onChangeText={setDiscountedPriceText}
              keyboardType="decimal-pad"
              placeholder="Optional"
              placeholderTextColor={colors.textTertiary}
            />
            {errors.discounted_price && <Text style={styles.errorText}>{errors.discounted_price}</Text>}
          </View>
        </View>

        <Text style={styles.label}>Category</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.categoryScroll}>
          {categories.map((cat) => (
            <TouchableOpacity
              key={cat.id}
              style={[
                styles.categoryPill,
                form.category_id === cat.id && styles.categoryPillActive,
              ]}
              onPress={() => updateField("category_id", cat.id)}
            >
              <Text
                style={[
                  styles.categoryPillText,
                  form.category_id === cat.id && styles.categoryPillTextActive,
                ]}
              >
                {cat.name}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
        {errors.category_id && <Text style={styles.errorText}>{errors.category_id}</Text>}

        {isNew ? (
          <View style={styles.switchRow}>
            <Text style={styles.label}>Available</Text>
            <Switch
              value={form.is_available}
              onValueChange={(v) => updateField("is_available", v)}
              trackColor={{ false: colors.separator, true: colors.success }}
            />
          </View>
        ) : (
          // An existing dish is put on or off sale from the Products list only:
          // that switch checks stock and the kitchen's auto sold-out, this form
          // never wrote either (menu-04). Here it is a status line.
          <View style={styles.switchRow}>
            <View style={styles.availabilityCopy}>
              <Text style={styles.label}>{form.is_available ? "On sale" : "Sold out"}</Text>
              <Text style={styles.availabilityHint}>Turn it on or off from the Products list.</Text>
            </View>
          </View>
        )}
        <View style={styles.switchRow}>
          <Text style={styles.label}>Featured</Text>
          <Switch
            value={form.is_featured}
            onValueChange={(v) => updateField("is_featured", v)}
            trackColor={{ false: colors.separator, true: colors.primary }}
          />
        </View>
        <GovEligibleSwitch
          subject="item"
          value={form.gov_discount_eligible}
          onChange={(v) => updateField("gov_discount_eligible", v)}
        />
      </Card>

      <Card title="Variations & Add-ons" style={styles.card}>
        <ModifierGroupsEditor
          groups={modifierGroups}
          errors={modifierErrors}
          onChange={setModifierGroups}
          disabled={isSaving}
        />
      </Card>

      {!isNew && (
        <Card title="Ingredients (Recipe)" style={styles.card}>
          <Text style={styles.recipeHint}>
            Wire this product to inventory so each sale deducts stock automatically.
          </Text>
          <TouchableOpacity
            style={styles.secondaryButton}
            onPress={() => {
              keepFormOnReturnRef.current = true;
              router.push(recipeHref(productId as string));
            }}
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
              <Text style={styles.marginText}>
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

      <TouchableOpacity
        style={[styles.saveButton, isSaving && { opacity: 0.6 }]}
        onPress={handleSave}
        disabled={isSaving}
      >
        <Text style={styles.saveButtonText}>{isSaving ? "Saving..." : "Save Product"}</Text>
      </TouchableOpacity>

      {!isNew && (
        <TouchableOpacity style={styles.deleteButton} onPress={handleDelete}>
          <Text style={styles.deleteButtonText}>Delete Product</Text>
        </TouchableOpacity>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  recipeHint: {
    ...typography.caption,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  content: { padding: spacing.xl, paddingTop: 60, paddingBottom: spacing.xxl },
  title: { ...typography.title, color: colors.textPrimary, marginBottom: spacing.lg },
  imagePicker: {
    height: 160,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.separator,
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.lg,
    overflow: "hidden",
  },
  image: { width: "100%", height: "100%" },
  imagePlaceholder: { ...typography.body, color: colors.textSecondary },
  card: { marginBottom: spacing.lg, ...shadow.sm },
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
  multiline: { minHeight: 80, textAlignVertical: "top" },
  errorText: { ...typography.small, color: colors.danger, marginTop: spacing.xs },
  row: { flexDirection: "row", gap: spacing.md },
  rowItem: { flex: 1 },
  categoryScroll: { marginTop: spacing.xs },
  categoryPill: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.separator,
    marginRight: spacing.sm,
  },
  categoryPillActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  categoryPillText: { ...typography.caption, color: colors.textSecondary, fontWeight: "500" },
  categoryPillTextActive: { color: colors.textOnDark },
  switchRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: spacing.md },
  availabilityCopy: { flex: 1, gap: 2 },
  availabilityHint: { ...typography.caption, color: colors.textMuted },
  marginSummary: { marginTop: spacing.sm },
  marginText: { ...typography.caption, color: colors.textSecondary },
  secondaryButton: {
    marginTop: spacing.md,
    backgroundColor: colors.primaryLight,
    borderRadius: radius.full,
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  secondaryButtonText: { ...typography.body, color: colors.primary, fontWeight: "700" },
  saveButton: {
    backgroundColor: colors.primary,
    borderRadius: radius.full,
    paddingVertical: spacing.lg,
    alignItems: "center",
    marginTop: spacing.sm,
  },
  saveButtonText: { ...typography.body, color: colors.textOnDark, fontWeight: "700" },
  deleteButton: { alignItems: "center", marginTop: spacing.lg },
  deleteButtonText: { ...typography.body, color: colors.danger, fontWeight: "600" },
});
