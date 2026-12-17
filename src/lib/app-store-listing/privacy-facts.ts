/**
 * What a store's customer app collects, said ONCE: the hosted privacy page,
 * App Studio's Apple "App Privacy" answers and Google Play's Data safety form
 * all read this list, so the three never disagree.
 *
 * Checked against the app on 2026-11-13 (customer-app/): sign-in by mobile
 * number + texted code, optional name, typed delivery address (searched on our
 * server; the app never reads the phone's location), order notes and checkout
 * answers, order and stamp history, an Expo push token while signed in. No
 * camera, photo library, contacts, location permission, analytics or crash SDK,
 * no ads, no tracking. A new permission or SDK in the app must be added here.
 *
 * Pure and client-safe.
 */

/** Apple's data types (App Store Connect › App Privacy), as Apple names them. */
export type AppleDataType = 'Name' | 'Phone Number' | 'Physical Address' | 'Purchase History' | 'User ID' | 'Device ID' | 'Other User Content'

/** Google Play's data types (Data safety), as the form names them. */
export type PlayDataType =
  | 'Name'
  | 'Phone number'
  | 'Address'
  | 'Purchase history'
  | 'User IDs'
  | 'Device or other IDs'
  | 'Other user-generated content'

export type PlayPurpose = 'App functionality' | 'Account management'

export interface CollectedData {
  id: string
  /** Plain words for the privacy page. */
  label: string
  /** What it is used for, for the privacy page. */
  use: string
  /** Optional = the customer can use the app without giving it. */
  isOptional: boolean
  apple: AppleDataType
  play: { type: PlayDataType; purposes: PlayPurpose[]; isShared: boolean }
}

/**
 * "Shared" in Play's sense = handed to another company: the store itself (it
 * makes and hands over the order) and, for delivery, the courier it books.
 * Our own providers (hosting, the SMS sender) are service providers, not sharing.
 */
export const COLLECTED_DATA: readonly CollectedData[] = [
  {
    id: 'phone',
    label: 'Your mobile number',
    use: 'To sign you in with a one-time code and so the store can reach you about an order.',
    isOptional: false,
    apple: 'Phone Number',
    play: { type: 'Phone number', purposes: ['App functionality', 'Account management'], isShared: true },
  },
  {
    id: 'name',
    label: 'Your name, if you give it',
    use: 'So the store knows whose order it is.',
    isOptional: true,
    apple: 'Name',
    play: { type: 'Name', purposes: ['App functionality', 'Account management'], isShared: true },
  },
  {
    id: 'address',
    label: 'Your delivery address and the spot you pin on the map',
    use: 'Only for delivery orders: to price the delivery and guide the rider.',
    isOptional: true,
    apple: 'Physical Address',
    play: { type: 'Address', purposes: ['App functionality'], isShared: true },
  },
  {
    id: 'orders',
    label: 'Your orders, payments you report and stamps you collect',
    use: 'To prepare your order, show your order history and keep your stamp card.',
    isOptional: false,
    apple: 'Purchase History',
    play: { type: 'Purchase history', purposes: ['App functionality'], isShared: true },
  },
  {
    id: 'notes',
    label: 'Notes and answers you type at checkout',
    use: 'So the store can prepare the order the way you asked.',
    isOptional: true,
    apple: 'Other User Content',
    play: { type: 'Other user-generated content', purposes: ['App functionality'], isShared: true },
  },
  {
    id: 'account',
    label: 'An account number we create for you',
    use: 'To keep you signed in on this phone.',
    isOptional: false,
    apple: 'User ID',
    play: { type: 'User IDs', purposes: ['App functionality', 'Account management'], isShared: false },
  },
  {
    id: 'push',
    label: 'A notification token for this phone, if you allow notifications',
    use: 'To tell you when your order is accepted, ready or on its way.',
    isOptional: true,
    apple: 'Device ID',
    play: { type: 'Device or other IDs', purposes: ['App functionality'], isShared: false },
  },
]

/** The same answers for every data type, on both stores. */
export const PRIVACY_PRACTICES = {
  isLinkedToIdentity: true,
  isUsedForTracking: false,
  isSold: false,
  hasAds: false,
  isEncryptedInTransit: true,
  canRequestDeletion: true,
} as const

/** Who to write to about personal data (the platform's privacy contact, also on /privacy). */
export const PRIVACY_CONTACT_EMAIL = 'webnogosyo3@gmail.com'

/** What deleting the app account removes and keeps (delete_customer_app_account). */
export const DELETION_FACTS = {
  removed: [
    'Your app account and sign-in on every phone',
    'The name you saved in the app',
    'Your order history in the app',
    'Notification tokens for your phones',
  ],
  kept: [
    'Orders you placed and stamps you collected stay with the store as its sales records. Ask the store or write to us if you want those erased too.',
  ],
} as const

/** Paths of the hosted pages, under the store's own address. */
export const APP_PAGE_PATHS = {
  privacy: '/app/privacy',
  support: '/app/support',
  deleteAccount: '/app/delete-account',
} as const
