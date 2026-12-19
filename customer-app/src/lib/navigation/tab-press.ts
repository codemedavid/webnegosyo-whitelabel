/**
 * What a tap on a tab does. Kept apart from the tab bar so it can be tested
 * without rendering.
 *
 * Expo Router 58 hands a custom tab bar an `emitter` and `navigateToTab`
 * instead of the old `navigation` object. Reading `navigation` there gives
 * `undefined`, so every tab tap would throw.
 */
export interface TabPressEmitter {
  emit: (event: { type: 'tabPress'; target: string; canPreventDefault: true }) => { defaultPrevented: boolean }
}

export function pressTab(input: {
  emitter: TabPressEmitter
  navigateToTab: (routeKey: string) => void
  routeKey: string
  isFocused: boolean
}): void {
  const event = input.emitter.emit({ type: 'tabPress', target: input.routeKey, canPreventDefault: true })
  if (!input.isFocused && !event.defaultPrevented) input.navigateToTab(input.routeKey)
}
