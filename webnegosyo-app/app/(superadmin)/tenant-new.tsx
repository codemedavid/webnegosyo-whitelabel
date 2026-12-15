import React, { useState } from "react";
import { View, Text, ScrollView, StyleSheet } from "react-native";
import { router, type Href } from "expo-router";
import { callBridge } from "../../lib/superadmin/bridge-client";
import { cleanSlugInput, suggestSlug, validateNewStoreForm } from "../../lib/superadmin/store-forms";
import { getWebAppUrl } from "../../lib/web-app-url";
import { ScreenHeader } from "../../components/superadmin/ScreenHeader";
import { FormButton, FormError, FormField } from "../../components/superadmin/FormField";
import { colors, radius, shadow, spacing, typography } from "../../theme/colors";

function webHost(): string {
  return getWebAppUrl().replace(/^https?:\/\//, "");
}

export default function NewStoreScreen() {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  /** Once someone types the address themselves, the name stops overwriting it. */
  const [isSlugEdited, setIsSlugEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const handleNameChange = (next: string) => {
    setName(next);
    if (!isSlugEdited) setSlug(suggestSlug(next));
  };

  const handleSlugChange = (next: string) => {
    const cleaned = cleanSlugInput(next);
    setSlug(cleaned);
    setIsSlugEdited(cleaned !== "");
  };

  const handleCreate = async () => {
    const checked = validateNewStoreForm({ name, slug });
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setError(null);
    setIsSaving(true);
    const result = await callBridge<{ tenantId: string; slug: string }>("tenant-create", { ...checked.payload });
    setIsSaving(false);
    if (!result.ok || !result.data?.tenantId) {
      setError(result.ok ? "The store was made but could not be opened. Find it in the store list." : result.error);
      return;
    }
    router.replace(`/(superadmin)/tenant/${result.data.tenantId}` as Href);
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <ScreenHeader title="New store" onBack={() => router.back()} />

      <View style={styles.body}>
        <View style={styles.note}>
          <Text style={styles.noteText}>
            This makes an empty store with plain colors. Its branding, menu and logins are set up afterwards.
          </Text>
          <Text style={styles.noteText}>
            For a customer who already paid, a set-up link is usually better: they upload their logo and menu
            photo and the store is built for them.
          </Text>
          <FormButton
            label="Make a set-up link instead"
            variant="secondary"
            compact
            onPress={() => router.replace("/(superadmin)/links" as Href)}
            disabled={isSaving}
          />
        </View>

        <View style={styles.card}>
          <FormField label="Store name" value={name} onChange={handleNameChange} placeholder="Juan's Kitchen" />
          <FormField
            label="Web address"
            value={slug}
            onChange={handleSlugChange}
            placeholder="juans-kitchen"
            autoCapitalize="none"
            hint={
              slug
                ? `${webHost()}/${slug} (lowercase letters, numbers and dashes)`
                : "Lowercase letters, numbers and dashes. Filled in from the name."
            }
          />
          <FormError message={error} />
          <FormButton
            label={isSaving ? "Making the store…" : "Make the store"}
            onPress={() => void handleCreate()}
            disabled={isSaving}
          />
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: spacing.xxl * 2 },
  body: { padding: spacing.lg, gap: spacing.md },
  note: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.separator,
  },
  noteText: { ...typography.caption, color: colors.textSecondary },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadow.sm,
  },
});
