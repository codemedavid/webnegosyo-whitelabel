/**
 * Web build only (Expo web preview, used for QA screen recordings).
 *
 * Browsers have no native push module here, so `useLastNotificationResponse`
 * throws on web and takes the whole app down. Phones keep using
 * use-push-routing.ts; Metro picks this file only when bundling for web.
 */
export function usePushRouting(): void {}
