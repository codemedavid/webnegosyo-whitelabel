'use server'

import { checkActionRateLimit } from '@/lib/action-rate-limit'
import { joinFormSchema } from '@/lib/onboarding/invites/schema'
import { createAdminClient } from '@/lib/supabase/admin'
import { offers, totalLabel } from '@/components/smartmenu-home/offers'

export async function requestSetup(offerId: string, form: FormData) {
  const offer = offers.find((option) => option.id === offerId)
  const result = joinFormSchema.safeParse({
    business_name: form.get('business_name'),
    name: form.get('name'),
    email: form.get('email'),
    phone: form.get('phone'),
  })
  if (!offer || !result.success) return { error: 'Check your plan, name, business and contact details.' }
  const { business_name, name, email, phone } = result.data
  const mobile = phone.replace(/[\s()-]/g, '').replace(/^\+?63/, '0')
  if (!/^09\d{9}$/.test(mobile))
    return { error: 'Enter a Philippine mobile number starting with 09 or +639.' }

  const unavailable = { error: 'We couldn’t save your request. Please try again or message us on Messenger.' }
  try {
    const rate = await checkActionRateLimit('smartmenu-setup-request', {
      limit: 5,
      windowSec: 3600,
      onRedisFailure: 'instance',
    })
    if (!rate.allowed)
      return { error: 'Too many requests. Please try again later or message us on Messenger.' }
    const { error } = await createAdminClient({ timeoutMs: 8000 })
      .from('app_signup_requests')
      .insert({
        business_name,
        contact_name: name,
        email,
        phone: mobile,
        source: 'smartmenu_home',
        message: [offer.label, totalLabel(offer)].join(' · '),
        status: 'new',
      })
    if (error) {
      console.error('[smartmenu] setup request failed', error.code)
      return unavailable
    }
    return { error: null }
  } catch {
    return unavailable
  }
}
