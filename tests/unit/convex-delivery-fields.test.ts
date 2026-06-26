import { resolveConvexDeliveryFields } from '@/lib/convex-delivery-fields'

describe('resolveConvexDeliveryFields', () => {
  it('returns an empty object when there is no customer data', () => {
    expect(resolveConvexDeliveryFields(undefined)).toEqual({})
    expect(resolveConvexDeliveryFields(null)).toEqual({})
    expect(resolveConvexDeliveryFields({})).toEqual({})
  })

  it('pulls the delivery address out of customer data', () => {
    const fields = resolveConvexDeliveryFields({ delivery_address: '123 Madrid St, Lucena' })
    expect(fields.deliveryAddress).toBe('123 Madrid St, Lucena')
  })

  it('coerces latitude/longitude to numbers', () => {
    const fields = resolveConvexDeliveryFields({
      delivery_address: '123 Madrid St',
      delivery_lat: '13.93',
      delivery_lng: 121.62,
    })
    expect(fields.deliveryLatitude).toBe(13.93)
    expect(fields.deliveryLongitude).toBe(121.62)
  })

  it('omits a blank address and non-numeric coordinates', () => {
    const fields = resolveConvexDeliveryFields({
      delivery_address: '   ',
      delivery_lat: 'not-a-number',
      delivery_lng: '',
    })
    expect(fields.deliveryAddress).toBeUndefined()
    expect(fields.deliveryLatitude).toBeUndefined()
    expect(fields.deliveryLongitude).toBeUndefined()
  })

  it('ignores coordinates when no address is present', () => {
    // Coordinates without an address are not useful to Lalamove and would only
    // add noise — the address is the field the booking flow actually requires.
    const fields = resolveConvexDeliveryFields({ delivery_lat: 13.93, delivery_lng: 121.62 })
    expect(fields).toEqual({})
  })
})
