import { pressTab } from './tab-press'

function setup(defaultPrevented = false) {
  const emit = jest.fn(() => ({ defaultPrevented }))
  const navigateToTab = jest.fn()
  return { emitter: { emit }, emit, navigateToTab }
}

describe('pressTab', () => {
  it('tells listeners about the tap, then opens the tab', () => {
    const { emitter, emit, navigateToTab } = setup()
    pressTab({ emitter, navigateToTab, routeKey: 'order-key', isFocused: false })
    expect(emit).toHaveBeenCalledWith({ type: 'tabPress', target: 'order-key', canPreventDefault: true })
    expect(navigateToTab).toHaveBeenCalledWith('order-key')
  })

  it('does not navigate again when the tab is already open', () => {
    const { emitter, emit, navigateToTab } = setup()
    pressTab({ emitter, navigateToTab, routeKey: 'home-key', isFocused: true })
    expect(emit).toHaveBeenCalledTimes(1)
    expect(navigateToTab).not.toHaveBeenCalled()
  })

  it('stays put when a screen cancels the tap', () => {
    const { emitter, navigateToTab } = setup(true)
    pressTab({ emitter, navigateToTab, routeKey: 'scan-key', isFocused: false })
    expect(navigateToTab).not.toHaveBeenCalled()
  })
})
