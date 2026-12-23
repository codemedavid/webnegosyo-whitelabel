'use server'

import { z } from 'zod'
import { defineAction } from '@/platform/http/define-action'
import { joinFormSchema } from '@/lib/onboarding/invites/schema'
import { saveSmartMenuSetupRequest } from '@/lib/onboarding/start'
import { offers, totalLabel } from '@/components/smartmenu-home/offers'

const invalid = { error: 'Check your plan, name, business and contact details.' }
const unavailable = { error: 'We couldn’t save your request. Please try again or message us on Messenger.' }

export const requestSetup = defineAction({
  auth: { kind: 'public' },
  rateLimit: { per: 'ip', bucket: 'smartmenu-setup-request', max: 5, window: '1h', onRedisFailure: 'instance' },
  args: [z.string().max(30), z.instanceof(FormData)],
  onRefusal: ({ code }) => {
    if (code === 'rate-limited') return { error: 'Too many requests. Please try again later or message us on Messenger.' }
    return code === 'invalid' ? invalid : unavailable
  },
  handler: async ({ args: [offerId, form] }) => {
    const offer = offers.find((option) => option.id === offerId)
    const result = joinFormSchema.safeParse({
      business_name: form.get('business_name'),
      name: form.get('name'),
      email: form.get('email'),
      phone: form.get('phone'),
    })
    if (!offer || !result.success) return invalid
    const { business_name, name, email, phone } = result.data
    const mobile = phone.replace(/[\s()-]/g, '').replace(/^\+?63/, '0')
    if (!/^09\d{9}$/.test(mobile))
      return { error: 'Enter a Philippine mobile number starting with 09 or +639.' }

    const saved = await saveSmartMenuSetupRequest({
      business_name,
      contact_name: name,
      email,
      phone: mobile,
      message: [offer.label, totalLabel(offer)].join(' · '),
    })
    return saved ? { error: null } : unavailable
  },
})
