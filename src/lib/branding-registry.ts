/**
 * Branding Studio field registry + cascade resolver.
 *
 * Single source of truth for the /[tenant]/admin/branding editor: the eight
 * editor surfaces, the tenant columns each field maps to, and how unset
 * fields inherit values. Every field id is a real `tenants` column accepted
 * by `saveBrandingAction`'s schema (src/app/actions/branding.ts), and every
 * inherit chain mirrors the runtime fallbacks in `getTenantBranding`
 * (src/lib/branding-utils.ts) so the panel's "↳ Inherits" labels are truthful.
 */

// Design pickers take their options straight from the design registries, so a
// design is selectable in the Studio exactly when it is registered.
import { CARD_TEMPLATES, CARD_TEMPLATE_IDS, DEFAULT_CARD_TEMPLATE } from '@/lib/card-templates'
import { PAGE_LAYOUT_IDS, DEFAULT_PAGE_LAYOUT } from '@/lib/page-layouts'
import { HEADER_TEMPLATE_IDS, DEFAULT_HEADER_TEMPLATE, HEADER_CART_STYLES, DEFAULT_HEADER_CONFIG } from '@/lib/header-templates'
import { CART_TEMPLATE_IDS, DEFAULT_CART_TEMPLATE } from '@/lib/cart-templates'
import { CHECKOUT_TEMPLATE_IDS, DEFAULT_CHECKOUT_TEMPLATE } from '@/lib/checkout-templates'
import { CARD_STYLE_FIELDS } from '@/lib/card-style'
import { DEFAULT_MOBILE_GRID_COLUMNS } from '@/lib/storefront-device-layout'
import { STOREFRONT_PACK_IDS, DEFAULT_STOREFRONT_PACK } from '@/lib/storefront-packs'
import { foldPackSettings, isPackFieldId, packStudioSections } from '@/lib/storefront-pack-studio'
import { STOREFRONT_LABELS, STOREFRONT_LABEL_KEYS, type LabelScreen } from '@/lib/storefront-labels'
import { SECTION_SCHEME_IDS } from '@/lib/section-schemes'
import { isJsonColumnFieldId } from '@/lib/branding-studio/studio-columns'
import { LOYALTY_STYLE_SECTIONS, TRACKING_STYLE_SECTIONS } from '@/lib/tracking-style/studio-sections'
import { PAYMENT_STEP_STYLE_SECTIONS } from '@/lib/payment-step/studio-sections'

export type BrandingFieldType = 'color' | 'toggle' | 'select' | 'text' | 'number' | 'note' | 'product' | 'banners' | 'image'

export interface BrandingField {
  id: string
  label: string
  type: BrandingFieldType
  /** Select options (first option is not implicitly the default). */
  options?: readonly string[]
  /** Select fields only: words shown for an option instead of its stored value. */
  optionLabels?: Readonly<Record<string, string>>
  /** Value used when nothing in draft/tenant/inherit chain is set. */
  default?: string | number | boolean | null
  /** Registry field id this field inherits from when unset. */
  inheritsFrom?: string
  /** Only shown while the mobile preview is active. */
  mobileOnly?: boolean
  /**
   * Edits always target the field's real tenant column, never the per-device
   * `mobile_overrides` map — even while the mobile tab is active. For mobileOnly
   * settings (e.g. `mobile_grid_columns`) that already have a dedicated column
   * the storefront reads directly; routing them through overrides drops the save.
   */
  columnBacked?: boolean
  /**
   * Banners fields only: each banner also carries a landscape/portrait/square
   * format the editor must expose (the welcome page renders by format).
   */
  bannerFormats?: boolean
  placeholder?: string
  /** Text fields only: the longest value the store may save. */
  maxLength?: number
  min?: number
  max?: number
  /** Select fields only: render as a visual gallery instead of chips. */
  presentation?: 'card-gallery' | 'layout-gallery'
  /**
   * Show the field only while another field's resolved value is (or, with
   * `negate`, is not) one of `values` — e.g. knobs that only a subset of
   * templates respond to.
   */
  showWhen?: { fieldId: string; values: readonly string[]; negate?: boolean }
}

export interface BrandingSection {
  title: string
  fields: BrandingField[]
}

export interface BrandingSurface {
  id: 'global' | 'layout' | 'storefront' | 'categories' | 'welcome' | 'cart' | 'checkout' | 'payment' | 'upsell' | 'product' | 'tracking' | 'loyalty' | 'footer' | 'flash'
  label: string
  glyph: string
  description: string
  sections: BrandingSection[]
}

// ---------- field constructors ----------
const color = (id: string, label: string, def: string | null = null, inheritsFrom?: string): BrandingField =>
  ({ id, label, type: 'color', default: def, inheritsFrom })
const toggle = (id: string, label: string, def: boolean): BrandingField =>
  ({ id, label, type: 'toggle', default: def })
const select = (id: string, label: string, options: readonly string[], def: string, mobileOnly = false): BrandingField =>
  ({ id, label, type: 'select', options, default: def, mobileOnly })
const text = (id: string, label: string, placeholder = ''): BrandingField =>
  ({ id, label, type: 'text', default: '', placeholder })
const number = (id: string, label: string, def: number, min: number, max: number): BrandingField =>
  ({ id, label, type: 'number', default: def, min, max })

/** The store's own wording for one screen's labels (virtual fields over `storefront_labels`). */
function labelFields(screens: readonly LabelScreen[]): BrandingField[] {
  return STOREFRONT_LABEL_KEYS.filter((key) => screens.includes(STOREFRONT_LABELS[key].screen)).map((key) => ({
    id: `storefront_labels.${key}`,
    label: STOREFRONT_LABELS[key].label,
    type: 'text',
    default: '',
    placeholder: STOREFRONT_LABELS[key].example,
    maxLength: STOREFRONT_LABELS[key].maxLength,
    columnBacked: true,
  }))
}

/** A section's colour style (virtual field over `section_schemes`); "auto" keeps its own colours. */
function sectionStyle(section: 'header' | 'hero'): BrandingField {
  return { id: `section_schemes.${section}`, label: 'Colour style', type: 'select', options: SECTION_SCHEME_IDS, default: 'auto', columnBacked: true }
}
const note = (id: string, label: string): BrandingField => ({ id, label, type: 'note' })
// A picker whose options are the tenant's own menu items (supplied at runtime,
// not statically). Stored value is the selected menu item id, or '' for none.
const product = (id: string, label: string): BrandingField => ({ id, label, type: 'product', default: '' })
// An inline manager for the tenant's promotion banners (image + title +
// description, add/remove/reorder). Stored value is a PromotionBanner[].
// Always `columnBacked`: the value is an array, which the scalar-only
// `mobile_overrides` map rejects — so it must edit its tenant column even on
// the mobile tab. Banner content is shared across devices anyway.
const banners = (id: string, label: string, bannerFormats = false): BrandingField =>
  ({ id, label, type: 'banners', columnBacked: true, ...(bannerFormats ? { bannerFormats } : {}) })
// An image field: upload (ImageKit) or paste a URL. Stored value is the URL.
const image = (id: string, label: string, placeholder = 'https://…/photo.jpg'): BrandingField =>
  ({ id, label, type: 'image', default: '', placeholder })

const FLEXIBLE_CARD_TEMPLATES = CARD_TEMPLATES.filter((t) => t.isFlexible).map((t) => t.id)
const WHEN_FLEXIBLE_CARD = { fieldId: 'card_template', values: FLEXIBLE_CARD_TEMPLATES }
const CARD_STYLE_REGISTRY_FIELDS: BrandingField[] = CARD_STYLE_FIELDS.map((knob) => ({
  ...select(knob.column, knob.label, knob.options, 'auto'),
  showWhen: WHEN_FLEXIBLE_CARD,
}))

export const BRANDING_SURFACES: BrandingSurface[] = [
  {
    id: 'global',
    label: 'Global Brand',
    glyph: 'G',
    description: 'Foundation palette and theme. Every other surface inherits these when its own field is blank.',
    sections: [
      {
        title: 'Brand identity',
        fields: [
          image('logo_url', 'Logo', 'https://…/logo.png'),
          note('note_logo', 'Shown in the storefront header and carried into your Messenger order messages. A square or wide PNG with a transparent background works best.'),
        ],
      },
      {
        title: 'Theme',
        fields: [
          select('font_pair', 'Font pairing', ['theme', 'bold display', 'elegant serif', 'warm editorial', 'modern sans', 'clean geometric', 'retro slab', 'friendly rounded', 'hand lettered'], 'theme'),
          select('card_roundness', 'Corner style', ['theme', 'sharp', 'soft', 'round'], 'theme'),
          select('storefront_palette', 'Coordinated palette', ['theme', 'warm editorial', 'fine dining', 'cafe soft', 'bold diner', 'fresh green'], 'theme'),
        ],
      },
      {
        title: 'Brand palette',
        fields: [
          color('primary_color', 'Primary', '#111111'),
          color('secondary_color', 'Secondary', '#666666'),
          color('accent_color', 'Accent', '#ffd700'),
          color('background_color', 'Page background', '#ffffff'),
          color('border_color', 'Border', '#e5e7eb'),
          color('text_primary_color', 'Primary text', '#111111'),
          color('text_secondary_color', 'Secondary text', '#6b7280'),
          color('text_muted_color', 'Muted text', '#9ca3af'),
          color('link_color', 'Link', '#3b82f6'),
          color('success_color', 'Success', '#10b981'),
          color('warning_color', 'Warning', '#f59e0b'),
          color('error_color', 'Error', '#ef4444'),
        ],
      },
      {
        title: 'Buttons',
        fields: [
          color('button_primary_color', 'Primary button', null, 'primary_color'),
          color('button_primary_text_color', 'Primary button text', '#ffffff'),
          color('button_secondary_color', 'Secondary button', '#f3f4f6'),
          color('button_secondary_text_color', 'Secondary button text', '#111111'),
        ],
      },
    ],
  },
  {
    id: 'layout',
    label: 'Site Layout',
    glyph: 'L',
    description: 'The whole storefront design: its home page, menu page and checkout. Your colors, fonts and menu carry over to every design.',
    sections: [
      {
        title: 'Storefront design',
        fields: [
          { ...select('storefront_pack', 'Design', STOREFRONT_PACK_IDS, DEFAULT_STOREFRONT_PACK), columnBacked: true },
          note('note_storefront_pack', 'Classic storefront is your current single menu page. Other designs add their own home page and pages — preview them here before you publish.'),
        ],
      },
      ...packStudioSections(),
    ],
  },
  {
    id: 'storefront',
    label: 'Storefront',
    glyph: 'S',
    description: 'Menu page — announcement, header, hero, navigation, search and menu cards.',
    sections: [
      {
        title: 'Easy ordering',
        fields: [
          // columnBacked: one setting for every device, never a mobile override.
          { ...toggle('senior_friendly_mode', 'Senior-friendly mode', false), columnBacked: true },
          note('note_senior_friendly_mode', 'For stores with older customers. Makes text and buttons larger, pins a big "View cart" bar to the bottom of the menu, labels the cart and back buttons, shows a clear "Added to your cart" message, and adds step numbers (1 Choose food → 2 Check cart → 3 Your details → 4 Order sent) to the cart and checkout.'),
        ],
      },
      {
        title: 'Page background',
        fields: [
          image('background_image_url', 'Background image'),
          number('background_image_opacity', 'Image opacity (%)', 100, 0, 100),
          select('background_image_fit', 'Image fit', ['cover', 'contain', 'repeat'], 'cover'),
          select('background_image_position', 'Image position', ['center', 'top', 'bottom'], 'center'),
          select('background_image_attachment', 'Scroll behaviour', ['scroll', 'fixed'], 'scroll'),
          color('background_overlay_color', 'Overlay tint', '#000000'),
          number('background_overlay_opacity', 'Overlay opacity (%)', 0, 0, 100),
          note('note_page_background', 'Sits behind the menu and product pages, on top of the Page background color. Leave the image blank to tint the page with the overlay alone; set Overlay opacity to 0 to show the image untinted. A dark tint at 30–50% keeps text readable over busy photos.'),
        ],
      },
      {
        title: 'Announcement & promotions',
        fields: [
          toggle('is_announcement_visible', 'Show announcement', false),
          text('announcement_text', 'Text', 'Welcome!'),
          color('announcement_bg_color', 'Background', '#FFF4E5'),
          color('announcement_text_color', 'Text color', '#663C00'),
          toggle('is_promotion_visible', 'Show promotion banners', false),
          banners('promotion_banners', 'Promotion banners'),
        ],
      },
      {
        title: 'Header',
        fields: [
          sectionStyle('header'),
          select('header_template', 'Template', HEADER_TEMPLATE_IDS, DEFAULT_HEADER_TEMPLATE),
          toggle('header_show_logo', 'Show logo', true),
          toggle('header_show_name', 'Show business name', true),
          toggle('header_show_cart', 'Show cart button', true),
          toggle('header_show_search', 'Search in header', false),
          text('header_tagline', 'Tagline', 'Fresh daily · 11am–10pm'),
          color('header_tagline_color', 'Tagline color', null, 'text_muted_color'),
          toggle('header_sticky', 'Sticky header', true),
          toggle('header_blur', 'Blur backdrop', false),
          toggle('header_shadow', 'Drop shadow', false),
          select('header_logo_shape', 'Logo shape', ['circle', 'rounded', 'square'], 'circle'),
          select('header_height', 'Height', ['compact', 'standard', 'tall'], 'standard'),
          select('header_cart_style', 'Cart button', HEADER_CART_STYLES, DEFAULT_HEADER_CONFIG.cartStyle),
          color('header_color', 'Background', '#ffffff'),
          color('header_font_color', 'Title color', '#000000'),
          color('menu_main_header_text_color', 'Header text', null, 'text_primary_color'),
          color('menu_main_header_subtitle_color', 'Header subtitle', null, 'text_muted_color'),
          color('menu_cart_badge_background_color', 'Cart badge', null, 'primary_color'),
          color('menu_cart_badge_text_color', 'Cart badge text', null, 'button_primary_text_color'),
        ],
      },
      {
        title: 'Hero',
        fields: [
          toggle('hero_section_enabled', 'Show hero section', true),
          sectionStyle('hero'),
          select('hero_preset', 'Style', ['theme', 'centered', 'editorial', 'split', 'banner', 'collage', 'minimal', 'custom'], 'theme'),
          text('hero_kicker', 'Kicker (eyebrow)', 'Now serving'),
          text('hero_title', 'Title', 'Welcome to our menu'),
          text('hero_description', 'Description', 'Order your favorites for pickup or delivery.'),
          text('hero_cta_primary_label', 'Primary button', 'Order Now'),
          text('hero_cta_secondary_label', 'Secondary button', 'View Menu'),
          product('hero_featured_product_id', 'Featured product (hero card)'),
          text('hero_image_url', 'Fallback image URL', 'https://…/photo.jpg'),
          text('hero_link_url', 'Fallback image link', '/menu/item/… or https://…'),
          color('hero_title_color', 'Title color', null, 'text_primary_color'),
          color('hero_description_color', 'Description color', null, 'text_secondary_color'),
          color('hero_background_color', 'Section background'),
          color('hero_kicker_color', 'Kicker color', null, 'accent_color'),
          color('hero_cta_primary_color', 'Primary button color', null, 'accent_color'),
          color('hero_cta_primary_text_color', 'Primary button text', null, 'button_primary_text_color'),
          color('hero_cta_secondary_text_color', 'Secondary button text', null, 'hero_title_color'),
          note('note_hero_designer', 'Kicker and buttons appear on the richer hero styles (editorial, split, collage, centered, banner, minimal). A featured product turns the hero tile into a product card (image, price, Add to cart). With no product, paste a Fallback image URL (and optional link) to show a clickable image instead. "custom" shows the hero you built and published in the Hero Builder (Admin → Hero Builder) — publishing there switches this to custom for you.'),
        ],
      },
      {
        title: 'Category navigation',
        fields: [
          select('category_nav_style', 'Style', ['theme', 'pills', 'chips', 'underline'], 'theme'),
          color('menu_category_active_color', 'Active tab', null, 'primary_color'),
          color('menu_category_inactive_color', 'Inactive tab', null, 'text_secondary_color'),
          color('menu_category_header_color', 'Section headings', null, 'primary_color'),
        ],
      },
      {
        title: 'Search bar',
        fields: [
          toggle('search_bar_enabled', 'Show search bar', true),
          select('search_bar_style', 'Style', ['filled', 'outline', 'ghost'], 'filled'),
          select('search_bar_radius', 'Shape', ['pill', 'rounded', 'square'], 'pill'),
          color('search_bar_background', 'Background', null, 'cards_color'),
          color('search_bar_text', 'Text', null, 'text_primary_color'),
          color('search_bar_placeholder', 'Placeholder', null, 'text_muted_color'),
          color('search_bar_icon', 'Icon', null, 'text_muted_color'),
          color('search_bar_border', 'Border', null, 'border_color'),
          color('search_bar_focus_ring', 'Focus ring', null, 'primary_color'),
        ],
      },
      {
        title: 'Layout & menu cards',
        fields: [
          { ...select('page_layout', 'Page layout', PAGE_LAYOUT_IDS, DEFAULT_PAGE_LAYOUT), presentation: 'layout-gallery' },
          { ...select('card_template', 'Card template', CARD_TEMPLATE_IDS, DEFAULT_CARD_TEMPLATE), presentation: 'card-gallery' },
          { ...number('mobile_grid_columns', 'Grid columns (mobile)', DEFAULT_MOBILE_GRID_COLUMNS, 1, 2), mobileOnly: true, columnBacked: true },
          color('cards_color', 'Card background', '#ffffff'),
          color('cards_border_color', 'Card border', null, 'border_color'),
          color('card_title_color', 'Title text', null, 'text_primary_color'),
          color('card_price_color', 'Price text', null, 'primary_color'),
          color('card_description_color', 'Description text', null, 'text_secondary_color'),
        ],
      },
      {
        title: 'Card style',
        fields: [
          {
            ...note('note_card_style', 'Card style works with the flexible templates: Showcase, Atelier, Kiosk, Sticker, Menu Board and Arch. Pick one above to fine-tune it here.'),
            showWhen: { ...WHEN_FLEXIBLE_CARD, negate: true },
          },
          ...CARD_STYLE_REGISTRY_FIELDS,
        ],
      },
      {
        title: 'Item pop-ups',
        fields: [
          note('note_quickview', 'The pop-up for changing a dish already in the cart, and the item page offers (upgrades, "just added" sheet). The item page itself has its own screen (Product Detail).'),
          color('modal_background_color', 'Background', '#ffffff'),
          color('modal_title_color', 'Title', null, 'text_primary_color'),
          color('modal_price_color', 'Price', null, 'primary_color'),
          color('modal_description_color', 'Description', null, 'text_secondary_color'),
        ],
      },
      { title: 'Labels', fields: labelFields(['menu']) },
    ],
  },
  {
    // Custom panel surface: no registry fields — the studio renders its own
    // category manager (drag order + per-category layout/card template) and
    // publishes through the category actions, not the tenant columns.
    id: 'categories',
    label: 'Menu Layout',
    glyph: '☰',
    description:
      'Arrange menu categories and style each one — order, grid vs horizontal scroll, and a per-category card template. Changes preview live before you publish.',
    sections: [],
  },
  {
    id: 'welcome',
    label: 'Welcome Page',
    glyph: 'W',
    description:
      'Multi-branch starter page shown before the storefront — entry choice, promo banners and palette. Visible to customers only when the branch is picked before the menu.',
    sections: [
      {
        title: 'Welcome Builder',
        fields: [
          note(
            'note_welcome_builder',
            'Want full control? The Welcome Builder (Store Setup → Welcome Builder) lets you design this page block by block from ready-made templates, for single-location stores too. A published Welcome Builder page replaces the settings below.'
          ),
        ],
      },
      {
        title: 'Entry',
        fields: [
          select('welcome_entry_mode', 'Entry style', ['order_types', 'single_cta'], 'order_types'),
          toggle('welcome_show_order_types', 'Show order-type tiles', true),
          text('welcome_cta_text', 'Start button text', 'Start Ordering'),
        ],
      },
      {
        title: 'Header',
        fields: [
          toggle('welcome_show_header', 'Show store header (logo + name bar)', false),
          toggle('welcome_show_copy', 'Show heading and subheading', true),
          text('welcome_heading_text', 'Heading', 'Welcome to your store'),
          text('welcome_subheading_text', 'Subheading', 'How would you like your order?'),
          select('welcome_text_align', 'Header alignment', ['left', 'center'], 'left'),
          toggle('welcome_show_logo', 'Show store logo above the heading', false),
        ],
      },
      {
        title: 'Promo banners',
        fields: [
          note(
            'note_welcome_banners',
            'These banners live on the welcome page only — separate from the menu promotion banners. Pick landscape, portrait or square per banner.'
          ),
          banners('welcome_page_banners', 'Welcome banners', true),
        ],
      },
      {
        title: 'Palette',
        fields: [
          color('welcome_background_color', 'Page background'),
          color('welcome_heading_color', 'Heading'),
          color('welcome_subtext_color', 'Subheading'),
          color('welcome_tile_background_color', 'Tile background'),
          color('welcome_tile_icon_color', 'Tile icon', null, 'primary_color'),
          color('welcome_tile_text_color', 'Tile text'),
          color('welcome_cta_background_color', 'Start button', null, 'primary_color'),
          color('welcome_cta_text_color', 'Start button text'),
        ],
      },
    ],
  },
  {
    id: 'cart',
    label: 'Cart',
    glyph: 'C',
    description: 'Cart page. Blank colors inherit the global palette.',
    sections: [
      {
        title: 'Template',
        fields: [select('cart_template', 'Layout', CART_TEMPLATE_IDS, DEFAULT_CART_TEMPLATE)],
      },
      {
        title: 'Colors',
        fields: [
          color('cart_background_color', 'Background', null, 'background_color'),
          color('cart_card_background_color', 'Item background', null, 'cards_color'),
          color('cart_summary_background_color', 'Summary background', null, 'cards_color'),
          color('cart_text_color', 'Text', null, 'text_primary_color'),
          color('cart_muted_text_color', 'Muted text', null, 'text_muted_color'),
          color('cart_accent_color', 'Accent', null, 'button_primary_color'),
          color('cart_button_color', 'Button', null, 'cart_accent_color'),
          color('cart_button_text_color', 'Button text', null, 'button_primary_text_color'),
          color('cart_border_color', 'Border', null, 'border_color'),
        ],
      },
      { title: 'Labels', fields: labelFields(['cart']) },
    ],
  },
  {
    id: 'checkout',
    label: 'Checkout',
    glyph: 'K',
    description: 'Checkout page. Blank colors inherit the global palette.',
    sections: [
      {
        title: 'Template',
        fields: [select('checkout_template', 'Layout', CHECKOUT_TEMPLATE_IDS, DEFAULT_CHECKOUT_TEMPLATE)],
      },
      {
        title: 'Colors',
        fields: [
          color('checkout_background_color', 'Background', null, 'background_color'),
          color('checkout_card_background_color', 'Card background', null, 'cards_color'),
          color('checkout_summary_background_color', 'Summary background', null, 'cards_color'),
          color('checkout_text_color', 'Text', null, 'text_primary_color'),
          color('checkout_muted_text_color', 'Muted text', null, 'text_muted_color'),
          color('checkout_accent_color', 'Accent', null, 'button_primary_color'),
          color('checkout_button_color', 'Button', null, 'checkout_accent_color'),
          color('checkout_button_text_color', 'Button text', null, 'button_primary_text_color'),
          color('checkout_border_color', 'Border', null, 'border_color'),
        ],
      },
      { title: 'Labels', fields: labelFields(['checkout', 'confirmation']) },
    ],
  },
  {
    id: 'payment',
    label: 'Payment Step',
    glyph: '₱',
    description: 'The step after "Proceed to Payment" (methods with a QR, account details or proof of payment) — how it opens, the receipt upload, colours and wording. The upload shows only for methods set to "Require payment proof". Blank colours follow your checkout.',
    sections: [...PAYMENT_STEP_STYLE_SECTIONS, { title: 'Labels', fields: labelFields(['payment']) }],
  },
  {
    id: 'upsell',
    label: 'Upsell Modal',
    glyph: 'U',
    description: '"Before you go…" interstitial shown before checkout.',
    sections: [
      {
        title: 'Colors',
        fields: [
          note('note_upsell_settings', 'Enable/disable, title, subtitle and item picks live in Menu Engineering → Checkout Upsell settings.'),
          color('checkout_modal_background_color', 'Background', null, 'modal_background_color'),
          color('checkout_modal_title_color', 'Title', null, 'modal_title_color'),
          color('checkout_modal_description_color', 'Description', null, 'modal_description_color'),
          color('checkout_modal_price_color', 'Price', null, 'modal_price_color'),
          color('checkout_modal_button_color', 'Button', null, 'button_primary_color'),
          color('checkout_modal_button_text_color', 'Button text', null, 'button_primary_text_color'),
          color('checkout_modal_border_color', 'Border', null, 'border_color'),
        ],
      },
    ],
  },
  {
    id: 'product',
    label: 'Product Detail',
    glyph: 'P',
    description: 'The full product detail page — image, variations, add-ons, sticky footer and upsell sheets. Blank fields inherit the global brand palette.',
    // Product-detail styling lives in the dedicated `product_detail_settings`
    // table, not `tenants`, so its ~96 editable fields come from
    // PRODUCT_DETAIL_SECTIONS (product-detail-registry.ts). The Studio swaps in
    // that registry — and its own draft + publish path — for this surface.
    sections: [
      {
        title: 'Product detail page',
        fields: [note('note_product_detail', 'Every section of the product page is editable here — image, variations, add-ons, related items, sticky footer and the upsell bottom-sheets.')],
      },
      // Store-wide wording shown on the item page (a tenants column, not
      // product_detail_settings): the Studio lists it after the page's own sections.
      { title: 'Labels', fields: labelFields(['item']) },
    ],
  },
  {
    id: 'tracking',
    label: 'Order Status',
    glyph: 'O',
    description: 'The page customers follow their order on — banner, timeline, receipt and the ready alert. Blank colours follow your brand.',
    sections: [...TRACKING_STYLE_SECTIONS, { title: 'Labels', fields: labelFields(['tracking']) }],
  },
  {
    id: 'loyalty',
    label: 'Loyalty Card',
    glyph: 'L',
    description: 'The stamp card — on the order page, at checkout and on the rewards page. Blank colours follow the order page.',
    sections: [...LOYALTY_STYLE_SECTIONS, { title: 'Labels', fields: labelFields(['loyalty']) }],
  },
  {
    id: 'footer',
    label: 'Footer',
    glyph: 'F',
    description: 'Site footer — theme presets, contact, social and pages.',
    sections: [
      {
        title: 'Theme',
        fields: [
          toggle('footer_enabled', 'Show footer', true),
          select('footer_theme', 'Theme', ['auto', 'light', 'dark', 'brand', 'midnight', 'minimal', 'custom'], 'auto'),
        ],
      },
      {
        title: 'Content',
        fields: [
          text('footer_logo_url', 'Logo URL'),
          text('footer_business_name', 'Business name'),
          text('footer_tagline', 'Tagline'),
          text('footer_copyright_text', 'Copyright'),
          toggle('footer_show_powered_by', 'Show credit line', true),
          text('footer_powered_by_text', 'Credit line text', 'e.g. Made with love in Cebu'),
        ],
      },
      {
        title: 'Contact',
        fields: [
          text('footer_address', 'Address'),
          text('footer_phone', 'Phone'),
          text('footer_email', 'Email'),
          text('footer_whatsapp', 'WhatsApp'),
          text('footer_viber', 'Viber'),
        ],
      },
      {
        title: 'Social links',
        fields: [
          text('footer_facebook_url', 'Facebook URL'),
          text('footer_facebook_name', 'Facebook label'),
          text('footer_instagram_url', 'Instagram URL'),
          text('footer_instagram_name', 'Instagram label'),
          text('footer_tiktok_url', 'TikTok URL'),
          text('footer_tiktok_name', 'TikTok label'),
          text('footer_twitter_url', 'Twitter / X URL'),
          text('footer_twitter_name', 'Twitter / X label'),
          text('footer_youtube_url', 'YouTube URL'),
          text('footer_youtube_name', 'YouTube label'),
        ],
      },
      {
        title: 'Pages',
        fields: [
          note('note_footer_pages', 'Content shown on the public /about, /terms, /refund and /privacy routes. Leave blank to hide a page.'),
          text('footer_about_us', 'About us'),
          text('footer_terms_of_service', 'Terms of service'),
          text('footer_refund_policy', 'Refund policy'),
          text('footer_privacy_policy', 'Privacy policy'),
        ],
      },
      {
        title: 'Custom colors',
        fields: [
          note('note_footer_custom', 'Applied when theme is set to "custom".'),
          color('footer_background_color', 'Background', '#181512'),
          color('footer_text_color', 'Text', '#f5efe6'),
          color('footer_heading_color', 'Headings', '#ffffff'),
          color('footer_link_color', 'Links', null, 'accent_color'),
          color('footer_muted_color', 'Muted', '#a79e92'),
          color('footer_icon_color', 'Icons', '#f5efe6'),
          color('footer_icon_background_color', 'Icon background', '#332d24'),
          color('footer_border_color', 'Border', '#332d24'),
        ],
      },
    ],
  },
  {
    id: 'flash',
    label: 'Flash Screen',
    glyph: '✦',
    description: 'Splash shown while the storefront loads.',
    sections: [
      {
        title: 'Settings',
        fields: [
          toggle('flash_screen_feature_enabled', 'Enable flash feature', false),
          toggle('flash_screen_is_active', 'Active', false),
          text('flash_screen_title', 'Title', 'Loading menu...'),
          text('flash_screen_subtitle', 'Subtitle'),
          text('flash_screen_image_url', 'Image URL'),
          number('flash_screen_duration_ms', 'Duration (ms)', 2000, 500, 15000),
          color('flash_screen_background_color', 'Background', null, 'primary_color'),
          color('flash_screen_text_color', 'Text', '#ffffff'),
        ],
      },
    ],
  },
]

/** Every editable (non-note) field keyed by tenant column name. */
export const BRANDING_FIELD_INDEX: Record<string, BrandingField> = {}
for (const surface of BRANDING_SURFACES) {
  for (const section of surface.sections) {
    for (const field of section.fields) {
      if (field.type !== 'note') BRANDING_FIELD_INDEX[field.id] = field
    }
  }
}

type ValueBag = Record<string, unknown> | null | undefined

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === ''
}

/**
 * Raw value for a field: draft entry wins (a present-but-empty draft entry
 * means "cleared"), otherwise the saved tenant column. Returns undefined
 * when neither holds a usable value.
 */
function rawFieldValue(fieldId: string, draft: ValueBag, tenant: ValueBag): unknown {
  if (draft && Object.prototype.hasOwnProperty.call(draft, fieldId)) {
    const value = draft[fieldId]
    return isBlank(value) ? undefined : value
  }
  const saved = tenant?.[fieldId]
  return isBlank(saved) ? undefined : saved
}

/** True when the field holds an explicit value (draft clear beats saved). */
export function isFieldSet(fieldId: string, draft: ValueBag, tenant: ValueBag): boolean {
  return rawFieldValue(fieldId, draft, tenant) !== undefined
}

/**
 * Resolve a field through the cascade: draft → tenant column → inherit
 * chain → registry default.
 */
export function resolveFieldValue(fieldId: string, draft: ValueBag, tenant: ValueBag): unknown {
  let currentId: string | undefined = fieldId
  const visited = new Set<string>()
  let lastField: BrandingField | undefined
  while (currentId && !visited.has(currentId)) {
    visited.add(currentId)
    const field: BrandingField | undefined = BRANDING_FIELD_INDEX[currentId]
    if (!field) break
    lastField = field
    const value = rawFieldValue(currentId, draft, tenant)
    if (value !== undefined) return value
    currentId = field.inheritsFrom
  }
  // Nothing set anywhere in the chain — prefer the original field's default,
  // then the deepest ancestor's default (mirrors getTenantBranding fallbacks).
  const own = BRANDING_FIELD_INDEX[fieldId]
  if (own && !isBlank(own.default)) return own.default
  if (lastField && !isBlank(lastField.default)) return lastField.default
  return own?.default ?? null
}

/**
 * Label of the nearest set ancestor a blank field inherits from, or
 * 'Default' when the whole chain is unset.
 */
export function getInheritSourceLabel(fieldId: string, draft: ValueBag, tenant: ValueBag): string {
  let currentId = BRANDING_FIELD_INDEX[fieldId]?.inheritsFrom
  const visited = new Set<string>([fieldId])
  while (currentId && !visited.has(currentId)) {
    visited.add(currentId)
    const field = BRANDING_FIELD_INDEX[currentId]
    if (!field) break
    if (isFieldSet(currentId, draft, tenant)) return field.label
    currentId = field.inheritsFrom
  }
  return 'Default'
}

/**
 * True when a field's edits should write to its real tenant column rather than
 * the per-device `mobile_overrides` map. Desktop always edits the column; on the
 * mobile tab only `columnBacked` fields do (the rest become mobile overrides).
 */
export function editsTenantColumn(field: BrandingField, isMobile: boolean): boolean {
  return !isMobile || field.columnBacked === true
}

/**
 * Whether a field should show, given a resolver for other fields' current
 * (draft-aware, device-aware) values. Fields without `showWhen` always show.
 */
export function isFieldVisible(field: BrandingField, getValue: (fieldId: string) => unknown): boolean {
  if (!field.showWhen) return true
  const { fieldId, values, negate } = field.showWhen
  const current = getValue(fieldId)
  const isMatch = typeof current === 'string' && values.includes(current)
  return negate ? !isMatch : isMatch
}

/** All editable field ids belonging to one surface. */
export function getSurfaceFieldIds(surfaceId: BrandingSurface['id']): string[] {
  const surface = BRANDING_SURFACES.find((s) => s.id === surfaceId)
  if (!surface) return []
  return surface.sections.flatMap((section) =>
    section.fields.filter((f) => f.type !== 'note').map((f) => f.id)
  )
}

/**
 * Merge saved tenant values with the unsaved draft into a payload for
 * saveBrandingAction. Only registry-known columns are included; empty
 * strings pass through so a cleared override erases the saved column.
 * primary/secondary are required by the save schema, so they always carry
 * a non-empty value.
 */
export function buildPublishPayload(
  draft: Record<string, unknown>,
  tenant: ValueBag
): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  for (const fieldId of Object.keys(BRANDING_FIELD_INDEX)) {
    // Pack settings are virtual fields inside one jsonb column: folded below.
    if (isPackFieldId(fieldId) || isJsonColumnFieldId(fieldId)) continue
    const value = Object.prototype.hasOwnProperty.call(draft, fieldId)
      ? draft[fieldId]
      : tenant?.[fieldId]
    if (value === undefined || value === null) continue
    payload[fieldId] = value
  }
  payload.storefront_pack_settings = foldPackSettings(draft, tenant)
  if (isBlank(payload.primary_color)) {
    payload.primary_color = String(BRANDING_FIELD_INDEX.primary_color.default)
  }
  if (isBlank(payload.secondary_color)) {
    payload.secondary_color = String(BRANDING_FIELD_INDEX.secondary_color.default)
  }
  return payload
}

// ---------- palette presets ----------
export interface BrandingPreset {
  name: string
  values: Record<string, string>
}

export const BRANDING_PRESETS: BrandingPreset[] = [
  {
    name: 'Sunset Smash',
    values: {
      primary_color: '#1D1815', accent_color: '#E4572E', background_color: '#FFF6EC',
      border_color: '#EBDCCC', text_primary_color: '#1D1815', text_secondary_color: '#6F6F6F',
      text_muted_color: '#9C917E',
    },
  },
  {
    name: 'Crimson Slice',
    values: {
      primary_color: '#191919', accent_color: '#D7263D', background_color: '#FAFAF8',
      border_color: '#E8E8E4', text_primary_color: '#191919', text_secondary_color: '#6F6F6F',
      text_muted_color: '#9A9A9A',
    },
  },
  {
    name: 'Warm Bakery',
    values: {
      primary_color: '#3B2E25', accent_color: '#A4643C', background_color: '#FAF3E8',
      border_color: '#E9DAC5', text_primary_color: '#3B2E25', text_secondary_color: '#7C6C5C',
      text_muted_color: '#94816F',
    },
  },
  {
    name: 'Market Green',
    values: {
      primary_color: '#1C2B22', accent_color: '#2A6F4E', background_color: '#F4F7F2',
      border_color: '#DDE5DA', text_primary_color: '#1C2B22', text_secondary_color: '#5E6B60',
      text_muted_color: '#8B968C',
    },
  },
  {
    name: 'Blue Plate',
    values: {
      primary_color: '#141824', accent_color: '#2A6FDB', background_color: '#F6F7FB',
      border_color: '#E2E5EE', text_primary_color: '#141824', text_secondary_color: '#5D6472',
      text_muted_color: '#9298A6',
    },
  },
]

// ---------- generate palette from a single brand color ----------
function hexToHsl(hex: string): [number, number, number] {
  const m = hex.replace('#', '')
  const r = parseInt(m.substring(0, 2), 16) / 255
  const g = parseInt(m.substring(2, 4), 16) / 255
  const b = parseInt(m.substring(4, 6), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  let h = 0
  let s = 0
  const l = (max + min) / 2
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h /= 6
  }
  return [h, s, l]
}

function hslToHex(h: number, s: number, l: number): string {
  const f = (n: number): string => {
    const k = (n + h * 12) % 12
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return Math.round(c * 255).toString(16).padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

/**
 * Derive a coordinated storefront palette from one brand/logo color.
 * Ported from the Branding Studio design spec's generator.
 */
export function generatePaletteFromColor(hex: string): Record<string, string> {
  const [h, s] = hexToHsl(hex)
  return {
    accent_color: hex,
    primary_color: hslToHex(h, Math.min(s, 0.4), 0.11),
    background_color: hslToHex(h, Math.min(s, 0.5), 0.965),
    border_color: hslToHex(h, Math.min(s, 0.35), 0.88),
    text_primary_color: hslToHex(h, Math.min(s, 0.4), 0.11),
    // Capped by the seed's own saturation: a grey or black brand has no hue,
    // so its text greys stay neutral instead of picking up hue 0 (red).
    text_secondary_color: hslToHex(h, Math.min(s, 0.12), 0.42),
    text_muted_color: hslToHex(h, Math.min(s, 0.12), 0.6),
  }
}
