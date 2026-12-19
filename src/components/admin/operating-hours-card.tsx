'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Clock, Save } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { updateOperatingHoursAction } from '@/actions/tenants'
import { OperatingHoursEditor } from '@/components/admin/hours/operating-hours-editor'
import { buildDefaultOperatingHours, normalizeOperatingHours, type OperatingHours } from '@/lib/operating-hours'

interface OperatingHoursCardProps {
  tenantId: string
  initialHours: OperatingHours | null
  initialTimezone: string | null
  initialEnforce: boolean
  /** Branches running their own week instead of these hours (multi-branch stores). */
  branchesWithOwnHours?: number
  /** Where those branches are edited. */
  branchesHref?: string
}

export function OperatingHoursCard({
  tenantId,
  initialHours,
  initialTimezone,
  initialEnforce,
  branchesWithOwnHours = 0,
  branchesHref,
}: OperatingHoursCardProps) {
  const [hours, setHours] = useState<OperatingHours>(
    () => normalizeOperatingHours(initialHours) ?? buildDefaultOperatingHours()
  )
  const [enforce, setEnforce] = useState(initialEnforce)
  const [isSaving, setIsSaving] = useState(false)
  const timezone = initialTimezone || 'Asia/Manila'

  const handleSave = async () => {
    setIsSaving(true)
    try {
      const result = await updateOperatingHoursAction(tenantId, hours, timezone, enforce)
      if ('error' in result && result.error) {
        toast.error(result.error)
      } else {
        toast.success('Operating hours saved')
      }
    } catch {
      toast.error('Failed to save operating hours')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Clock className="h-5 w-5" /> Operating Hours
        </CardTitle>
        <CardDescription>
          Used for advance / scheduled orders — customers can only pick a pickup or delivery time while
          you&apos;re open. Switch a day off to mark it closed.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {/* Opt-in: without this, hours only shape advance-order slots and the
            storefront keeps accepting ASAP orders around the clock. */}
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3">
          <div className="max-w-md">
            <div className="font-medium">Close the storefront outside these hours</div>
            <p className="text-sm text-muted-foreground">
              Shows an &ldquo;Ordering is currently closed&rdquo; notice and stops new orders until you
              reopen. Scheduled / advance orders still go through.
            </p>
          </div>
          <Switch
            checked={enforce}
            onCheckedChange={setEnforce}
            aria-label="Close the storefront outside operating hours"
          />
        </div>

        <OperatingHoursEditor
          hours={hours}
          onChange={setHours}
          onCopiedMonday={() => toast.success("Applied Monday's hours to every day")}
        />

        {branchesWithOwnHours > 0 && (
          <p className="text-sm text-muted-foreground">
            {branchesWithOwnHours === 1
              ? '1 branch uses its own hours instead of these.'
              : `${branchesWithOwnHours} branches use their own hours instead of these.`}{' '}
            {branchesHref ? (
              <Link href={branchesHref} className="underline underline-offset-2 hover:text-foreground">
                Edit them in Branches
              </Link>
            ) : null}
          </p>
        )}

        <div className="flex justify-end pt-2">
          <Button onClick={handleSave} disabled={isSaving}>
            <Save className="mr-2 h-4 w-4" /> {isSaving ? 'Saving…' : 'Save Hours'}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
