import {
  getLalamoveDeliveryView,
  formatLalamoveStatus,
  type LalamoveOrderView,
} from '@/lib/lalamove-delivery-view'

// Minimal order shells for each lifecycle stage.
const noLalamove: LalamoveOrderView = {}
const quoteOnly: LalamoveOrderView = { lalamoveQuotationId: 'quote_123' }
const booked: LalamoveOrderView = {
  lalamoveQuotationId: 'quote_123',
  lalamoveOrderId: 'order_abc',
  lalamoveStatus: 'ASSIGNING_DRIVER',
}
const bookedWithDriver: LalamoveOrderView = {
  ...booked,
  lalamoveStatus: 'ON_GOING',
  lalamoveDriverName: 'Juan Dela Cruz',
  lalamoveDriverPhone: '+639170000000',
  lalamoveTrackingUrl: 'https://track.lalamove.com/abc',
}
const delivered: LalamoveOrderView = { ...bookedWithDriver, lalamoveStatus: 'COMPLETED' }
const cancelled: LalamoveOrderView = { ...booked, lalamoveStatus: 'CANCELLED' }

describe('getLalamoveDeliveryView', () => {
  describe('stage detection', () => {
    it('returns stage "none" when the order has no quotation and no booking', () => {
      expect(getLalamoveDeliveryView(noLalamove).stage).toBe('none')
    })

    it('returns stage "quotation" when a quote exists but no rider is booked', () => {
      expect(getLalamoveDeliveryView(quoteOnly).stage).toBe('quotation')
    })

    it('returns stage "booked" once a Lalamove order id exists', () => {
      expect(getLalamoveDeliveryView(booked).stage).toBe('booked')
    })

    it('treats a blank/whitespace order id as not booked (still quotation)', () => {
      const blank: LalamoveOrderView = { lalamoveQuotationId: 'q', lalamoveOrderId: '   ' }
      expect(getLalamoveDeliveryView(blank).stage).toBe('quotation')
    })
  })

  describe('quotation stage actions', () => {
    const view = getLalamoveDeliveryView(quoteOnly)

    it('allows booking a rider', () => {
      expect(view.canBook).toBe(true)
    })

    it('does not allow sync/cancel/priority-fee before booking', () => {
      expect(view.canSync).toBe(false)
      expect(view.canCancel).toBe(false)
      expect(view.canAddPriorityFee).toBe(false)
    })

    it('labels the status as a ready quote', () => {
      expect(view.statusLabel).toBe('Quote ready')
    })

    it('does not request an auto-sync (nothing booked yet)', () => {
      expect(view.shouldAutoSync).toBe(false)
    })
  })

  describe('booked stage — searching for a driver', () => {
    const view = getLalamoveDeliveryView(booked)

    it('cannot be re-booked', () => {
      expect(view.canBook).toBe(false)
    })

    it('exposes sync, cancel and priority-fee actions', () => {
      expect(view.canSync).toBe(true)
      expect(view.canCancel).toBe(true)
      expect(view.canAddPriorityFee).toBe(true)
    })

    it('reports it is still searching for a driver', () => {
      expect(view.isSearchingDriver).toBe(true)
      expect(view.hasDriver).toBe(false)
    })

    it('requests an auto-sync so the merchant sees live status on open', () => {
      expect(view.shouldAutoSync).toBe(true)
    })

    it('gives a friendly "finding a rider" label', () => {
      expect(view.statusLabel).toBe('Finding a rider…')
    })
  })

  describe('booked stage — driver assigned', () => {
    const view = getLalamoveDeliveryView(bookedWithDriver)

    it('reports the driver is assigned', () => {
      expect(view.hasDriver).toBe(true)
      expect(view.isSearchingDriver).toBe(false)
    })

    it('still allows sync/cancel/priority-fee while in transit', () => {
      expect(view.canSync).toBe(true)
      expect(view.canCancel).toBe(true)
      expect(view.canAddPriorityFee).toBe(true)
    })

    it('labels the on-going status', () => {
      expect(view.statusLabel).toBe('Rider on the way')
    })
  })

  describe('final states', () => {
    it('marks a completed delivery as final and disables actions', () => {
      const view = getLalamoveDeliveryView(delivered)
      expect(view.isFinal).toBe(true)
      expect(view.canSync).toBe(false)
      expect(view.canCancel).toBe(false)
      expect(view.canAddPriorityFee).toBe(false)
      expect(view.shouldAutoSync).toBe(false)
      expect(view.statusLabel).toBe('Delivered')
    })

    it('marks a cancelled delivery as final', () => {
      const view = getLalamoveDeliveryView(cancelled)
      expect(view.isFinal).toBe(true)
      expect(view.canCancel).toBe(false)
      expect(view.statusLabel).toBe('Cancelled')
    })
  })
})

describe('formatLalamoveStatus', () => {
  it('maps known Lalamove v3 statuses to friendly labels', () => {
    expect(formatLalamoveStatus('ASSIGNING_DRIVER')).toBe('Finding a rider…')
    expect(formatLalamoveStatus('ON_GOING')).toBe('Rider on the way')
    expect(formatLalamoveStatus('PICKED_UP')).toBe('Order picked up')
    expect(formatLalamoveStatus('COMPLETED')).toBe('Delivered')
    expect(formatLalamoveStatus('CANCELLED')).toBe('Cancelled')
    expect(formatLalamoveStatus('EXPIRED')).toBe('Expired')
  })

  it('is case-insensitive', () => {
    expect(formatLalamoveStatus('assigning_driver')).toBe('Finding a rider…')
  })

  it('falls back to "Booked" for an empty status', () => {
    expect(formatLalamoveStatus('')).toBe('Booked')
    expect(formatLalamoveStatus(null)).toBe('Booked')
    expect(formatLalamoveStatus(undefined)).toBe('Booked')
  })

  it('passes through an unknown status verbatim', () => {
    expect(formatLalamoveStatus('SOME_NEW_STATE')).toBe('SOME_NEW_STATE')
  })
})
