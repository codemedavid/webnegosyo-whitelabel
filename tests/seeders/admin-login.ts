/**
 * Fake store accounts for the admin login and password reset tests.
 *
 * Two stores, so tenant separation can be checked: "QA Login Cafe" (two
 * branches) and "QA Login Bistro". Every address is on `webnegosyo.test`, a
 * reserved domain that can never receive mail. The staging seed script
 * (`scripts/seed/admin-login-qa.ts`) creates the same accounts for QA.
 */

export const ADMIN_LOGIN_SEED_DOMAIN = 'webnegosyo.test'

export const SEED_STORES = {
  cafe: {
    id: '00000000-0000-4000-8000-00000000ca01',
    slug: 'qa-login-cafe',
    name: 'QA Login Cafe',
    logo_url: 'https://media.webnegosyo.com/qa/login-cafe-logo.png',
    brand_color: '#e4572e',
    primary_color: '#111111',
    branches: {
      makati: { id: '00000000-0000-4000-8000-0000000b0001', slug: 'makati', name: 'Makati' },
      cebu: { id: '00000000-0000-4000-8000-0000000b0002', slug: 'cebu', name: 'Cebu' },
    },
  },
  bistro: {
    id: '00000000-0000-4000-8000-00000000b501',
    slug: 'qa-login-bistro',
    name: 'QA Login Bistro',
    logo_url: '',
    brand_color: null,
    primary_color: '#0b6e4f',
    branches: {},
  },
} as const

export interface SeedAccount {
  key: string
  userId: string
  email: string | null
  role: 'admin' | 'superadmin' | 'platform_staff'
  tenantId: string | null
  tenantSlug: string | null
  isOwner: boolean
  outletId: string | null
  permissions: string[] | null
  platformPermissions?: string[]
}

const cafe = SEED_STORES.cafe
const bistro = SEED_STORES.bistro

export const SEED_ACCOUNTS = {
  cafeOwner: {
    key: 'cafeOwner',
    userId: '00000000-0000-4000-8000-0000000a0001',
    email: `owner+cafe@${ADMIN_LOGIN_SEED_DOMAIN}`,
    role: 'admin',
    tenantId: cafe.id,
    tenantSlug: cafe.slug,
    isOwner: true,
    outletId: null,
    permissions: null,
  },
  cafeManager: {
    key: 'cafeManager',
    userId: '00000000-0000-4000-8000-0000000a0002',
    email: `manager+cafe@${ADMIN_LOGIN_SEED_DOMAIN}`,
    role: 'admin',
    tenantId: cafe.id,
    tenantSlug: cafe.slug,
    isOwner: false,
    outletId: null,
    permissions: ['orders', 'menu', 'pos'],
  },
  cafeMakatiCashier: {
    key: 'cafeMakatiCashier',
    userId: '00000000-0000-4000-8000-0000000a0003',
    email: `cashier+makati@${ADMIN_LOGIN_SEED_DOMAIN}`,
    role: 'admin',
    tenantId: cafe.id,
    tenantSlug: cafe.slug,
    isOwner: false,
    outletId: cafe.branches.makati.id,
    permissions: ['orders', 'pos'],
  },
  bistroOwner: {
    key: 'bistroOwner',
    userId: '00000000-0000-4000-8000-0000000a0004',
    email: `owner+bistro@${ADMIN_LOGIN_SEED_DOMAIN}`,
    role: 'admin',
    tenantId: bistro.id,
    tenantSlug: bistro.slug,
    isOwner: true,
    outletId: null,
    permissions: null,
  },
  superadmin: {
    key: 'superadmin',
    userId: '00000000-0000-4000-8000-0000000a0005',
    email: `superadmin@${ADMIN_LOGIN_SEED_DOMAIN}`,
    role: 'superadmin',
    tenantId: null,
    tenantSlug: null,
    isOwner: false,
    outletId: null,
    permissions: null,
  },
  platformSupport: {
    key: 'platformSupport',
    userId: '00000000-0000-4000-8000-0000000a0006',
    email: `support@${ADMIN_LOGIN_SEED_DOMAIN}`,
    role: 'platform_staff',
    tenantId: null,
    tenantSlug: null,
    isOwner: false,
    outletId: null,
    permissions: ['orders'],
    platformPermissions: ['stores.view'],
  },
  /** An older account whose `app_users.email` was never filled: it gets no reset email (fails closed). */
  cafeLegacyNoEmail: {
    key: 'cafeLegacyNoEmail',
    userId: '00000000-0000-4000-8000-0000000a0007',
    email: null,
    role: 'admin',
    tenantId: cafe.id,
    tenantSlug: cafe.slug,
    isOwner: false,
    outletId: null,
    permissions: ['orders'],
  },
} as const satisfies Record<string, SeedAccount>

/** The `app_users`-shaped row the access checks read. */
export function appUserRowOf(account: SeedAccount) {
  return {
    role: account.role,
    tenant_id: account.tenantId,
    is_owner: account.isOwner,
    permissions: account.permissions,
    outlet_id: account.outletId,
    platform_permissions: account.platformPermissions ?? null,
  }
}

/** Live-queue orders for the two Cafe branches, plus one with no branch recorded. */
export type SeedOrder = { _id: string; outletId?: string; customerData?: { outlet_id?: string } }

export function seedCafeQueue(): Record<'pending' | 'confirmed' | 'preparing' | 'ready', SeedOrder[]> {
  const { makati, cebu } = cafe.branches
  return {
    pending: [
      { _id: 'qa-order-makati-1', outletId: makati.id, customerData: {} },
      { _id: 'qa-order-cebu-1', customerData: { outlet_id: cebu.id } },
      { _id: 'qa-order-unattributed', customerData: {} },
    ],
    confirmed: [{ _id: 'qa-order-makati-2', customerData: { outlet_id: makati.id } }],
    preparing: [{ _id: 'qa-order-cebu-2', outletId: cebu.id }],
    ready: [],
  }
}
