'use client'

import { useEffect } from 'react'
import { trackMetaPageView, trackMetaStandardEvent } from '@/lib/meta-browser'

interface MetaPageTrackerProps {
  standardEvent?: {
    name: string
    parameters?: Record<string, string | number | boolean>
  }
}

export function MetaPageTracker({ standardEvent }: MetaPageTrackerProps) {
  const eventName = standardEvent?.name
  const eventParameters = standardEvent?.parameters
  const eventParametersKey = JSON.stringify(eventParameters ?? {})

  useEffect(() => {
    trackMetaPageView()

    if (eventName) {
      trackMetaStandardEvent(eventName, eventParameters)
    }
  }, [eventName, eventParameters, eventParametersKey])

  return null
}
