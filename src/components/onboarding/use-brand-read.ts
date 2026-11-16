'use client'

import { useEffect, useRef, useState } from 'react'
import type { BrandKitRecord } from '@/lib/brand-kit/record'
import { requestOnboardingBrandRead } from './onboarding-api'

const POLL_INTERVAL_MS = 2500
/** Past the server's 15 s model deadline plus the fetch of both images. */
const MAX_POLLS = 16

export interface BrandReadState {
  /** The stored record (colours from the pixels, plus the AI read once it lands); null = no logo yet. */
  record: BrandKitRecord | null
  /** True while the AI is still looking at the logo. */
  isReading: boolean
}

/**
 * "Reading your brand…": once a logo is uploaded (the record arrives with the
 * upload), ask the server to read it and poll until the read lands. A new
 * logo or photo starts over. The owner's name and store type go along as
 * hints because the answers are only stored at submit.
 */
export function useBrandRead(
  token: string,
  initial: BrandKitRecord | null,
  hints: { storeName: string; storeType: string },
  isActive: boolean,
): BrandReadState {
  const [record, setRecord] = useState<BrandKitRecord | null>(initial)
  const [isGivenUp, setIsGivenUp] = useState(false)
  const hintsRef = useRef(hints)
  hintsRef.current = hints
  const key = initial ? `${initial.logoUrl}|${initial.vibeUrl ?? ''}` : ''

  // A fresh upload hands over a fresh record.
  useEffect(() => {
    setRecord(initial)
    setIsGivenUp(false)
  }, [initial])

  const needsRead = Boolean(initial) && initial?.readState !== 'done'

  useEffect(() => {
    if (!isActive || !key || !needsRead) return
    let isCancelled = false
    let polls = 0
    let timer: ReturnType<typeof setTimeout> | undefined

    const tick = async () => {
      const { storeName, storeType } = hintsRef.current
      const result = await requestOnboardingBrandRead(token, { storeName: storeName.slice(0, 60), storeType: storeType || undefined }).catch(() => ({ ok: false as const }))
      if (isCancelled) return
      polls += 1
      if (result.ok && result.data) {
        // Only a record for the logo on screen counts (a late answer for an old logo is ignored).
        if (`${result.data.logoUrl}|${result.data.vibeUrl ?? ''}` !== key) return
        setRecord(result.data)
        if (result.data.readState === 'done') return
      }
      if (polls < MAX_POLLS) timer = setTimeout(tick, POLL_INTERVAL_MS)
      else setIsGivenUp(true)
    }

    void tick()
    return () => {
      isCancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [token, key, needsRead, isActive])

  return { record, isReading: Boolean(record) && record?.readState !== 'done' && !isGivenUp }
}
