'use client'

/**
 * "Who to ask" — the team's shared collections worklist. One card per store:
 * what it owes (the same number the store sees), how long it's late, whether
 * it's trading, who asked last and what they promised. Actions: log an ask,
 * copy a message, check a receipt, set a plan, assign who asks.
 */

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { AlertTriangle, CheckCircle2, ChevronDown, Copy, FileText, MessageSquarePlus, UserRound } from 'lucide-react'
import type { Worklist, WorklistRow } from '@/lib/billing/collections-worklist'
import { formatDayKey, formatPeso } from '@/lib/billing/current-bill'
import { PLANS, PLAN_CODES, type PlanCode } from '@/lib/billing/plans'
import { METHOD_LABELS } from '@/lib/billing/receipt-submission'
import type { TeamMember } from '@/lib/billing/worklist-data'
import {
  assignCollectorAction,
  logCollectionContactAction,
  reviewReceiptAction,
  setStorePlanAction,
} from '@/app/actions/collections'
import { KpiCard, Panel } from '@/components/superadmin/ui/primitives'
import {
  DIALOG_CANCEL_BUTTON,
  DIALOG_FIELD,
  DIALOG_LABEL,
  DIALOG_PRIMARY_BUTTON,
} from '@/components/superadmin/ui/dialog-tokens'

const ACTION =
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/15 px-2.5 py-1.5 text-xs font-semibold text-white/75 transition-colors hover:border-white/25 hover:bg-white/[0.06] hover:text-white disabled:opacity-50'

const CHANNELS = [
  ['messenger', 'Messenger'],
  ['sms', 'Text'],
  ['call', 'Call'],
  ['email', 'Email'],
  ['in_person', 'In person'],
  ['other', 'Other'],
] as const

const GROUP_INK: Record<string, string> = {
  review: 'text-sky-300',
  missed_promise: 'text-red-300',
  ask_now: 'text-amber-300',
  promised: 'text-emerald-300',
  due_soon: 'text-white/70',
  set_plan: 'text-violet-300',
  dormant: 'text-white/45',
}

function statusLine(row: WorklistRow): string {
  const bill = row.bill
  switch (bill.state) {
    case 'not_set_up':
      return row.signupPlan ? `Signed up: ${PLANS[row.signupPlan.planCode].label}` : 'No plan yet'
    case 'due_soon':
      return `Due ${formatDayKey(bill.dueDayKey as string)} · in ${bill.daysUntilDue}d`
    case 'due_today':
      return 'Due today'
    case 'late':
      return `${bill.daysLate} ${bill.daysLate === 1 ? 'day' : 'days'} late`
    case 'on_hold':
      return `${bill.daysLate} days late · admin paused`
    case 'paused':
      return 'On hold by hand'
    default:
      return bill.state
  }
}

function askMessage(row: WorklistRow): string {
  const bill = row.bill
  const amount = formatPeso(bill.amountDuePhp || bill.cyclePricePhp)
  const greeting = `Hi ${row.name}!`
  const pay = 'You can pay through GCash or bank and upload your receipt on your Subscription page, or reply here. Salamat po!'
  if (bill.state === 'due_soon') return `${greeting} Friendly reminder: your WebNegosyo subscription (${amount}) is due on ${formatDayKey(bill.dueDayKey as string)}. ${pay}`
  if (bill.state === 'due_today') return `${greeting} Your WebNegosyo subscription (${amount}) is due today. ${pay}`
  if (bill.dueDayKey) return `${greeting} Your WebNegosyo subscription of ${amount} was due on ${formatDayKey(bill.dueDayKey)}. ${pay}`
  return `${greeting} Let's set up your WebNegosyo subscription so we can send your billing dates. ${pay}`
}

function manilaToday(): string {
  return new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10)
}

// ---------------------------------------------------------------------------

function LogAskForm({ row, onDone }: { row: WorklistRow; onDone: () => void }) {
  const [pending, start] = useTransition()
  const [channel, setChannel] = useState<(typeof CHANNELS)[number][0]>('messenger')
  const [note, setNote] = useState('')
  const [promisedOn, setPromisedOn] = useState('')
  const [nextFollowUp, setNextFollowUp] = useState('')

  return (
    <form
      className="mt-3 grid gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault()
        start(async () => {
          const result = await logCollectionContactAction({
            tenantId: row.tenantId,
            channel,
            note,
            promisedOn: promisedOn || null,
            nextFollowUp: nextFollowUp || null,
          })
          if (!result.success) return void toast.error(result.error)
          toast.success('Saved. Everyone on the team can see it.')
          onDone()
        })
      }}
    >
      {row.askedToday && (
        <p className="flex items-center gap-2 text-xs text-amber-300 sm:col-span-2">
          <AlertTriangle className="h-3.5 w-3.5" />
          {row.lastContact?.staffName ?? 'Someone'} already asked them today.
        </p>
      )}
      <label className="text-xs">
        <span className={DIALOG_LABEL}>How</span>
        <select className={DIALOG_FIELD} value={channel} onChange={(event) => setChannel(event.target.value as typeof channel)}>
          {CHANNELS.map(([value, label]) => (
            <option key={value} value={value} className="bg-neutral-900">{label}</option>
          ))}
        </select>
      </label>
      <label className="text-xs">
        <span className={DIALOG_LABEL}>They promised to pay on</span>
        <input type="date" className={DIALOG_FIELD} value={promisedOn} onChange={(event) => setPromisedOn(event.target.value)} />
      </label>
      <label className="text-xs sm:col-span-2">
        <span className={DIALOG_LABEL}>What they said</span>
        <input className={DIALOG_FIELD} value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} placeholder="Will send on Friday after payday" />
      </label>
      <label className="text-xs">
        <span className={DIALOG_LABEL}>Follow up on</span>
        <input type="date" className={DIALOG_FIELD} value={nextFollowUp} onChange={(event) => setNextFollowUp(event.target.value)} />
      </label>
      <div className="flex items-end justify-end gap-2">
        <button type="button" className={DIALOG_CANCEL_BUTTON} onClick={onDone} disabled={pending}>Cancel</button>
        <button type="submit" className={DIALOG_PRIMARY_BUTTON} disabled={pending}>{pending ? 'Saving…' : 'Save ask'}</button>
      </div>
    </form>
  )
}

function SetPlanForm({ row, onDone }: { row: WorklistRow; onDone: () => void }) {
  const initialCode: PlanCode = row.bill.planCode ?? row.signupPlan?.planCode ?? 'monthly_1499'
  const [pending, start] = useTransition()
  const [planCode, setPlanCode] = useState<PlanCode>(initialCode)
  const [monthly, setMonthly] = useState(String(row.signupPlan?.monthlyPricePhp ?? PLANS[initialCode].monthlyPricePhp))
  const [months, setMonths] = useState(String(row.bill.planCode ? row.bill.billingMonths : row.signupPlan?.billingMonths ?? PLANS[initialCode].billingMonths))
  const [cycle, setCycle] = useState(String(row.bill.planCode ? row.bill.cyclePricePhp : row.signupPlan?.cyclePricePhp ?? PLANS[initialCode].cyclePricePhp))
  const [firstDue, setFirstDue] = useState('')
  const needsFirstDue = !row.bill.paidThroughDayKey

  function pick(code: PlanCode) {
    setPlanCode(code)
    setMonthly(String(PLANS[code].monthlyPricePhp))
    setMonths(String(PLANS[code].billingMonths))
    setCycle(String(PLANS[code].cyclePricePhp))
  }

  return (
    <form
      className="mt-3 grid gap-3 rounded-xl border border-violet-400/20 bg-violet-400/[0.04] p-3 sm:grid-cols-4"
      onSubmit={(event) => {
        event.preventDefault()
        start(async () => {
          const result = await setStorePlanAction({
            tenantId: row.tenantId,
            planCode,
            monthlyPricePhp: Number(monthly),
            billingMonths: Number(months),
            cyclePricePhp: Number(cycle),
            firstDueDay: needsFirstDue && firstDue ? firstDue : null,
          })
          if (!result.success) return void toast.error(result.error)
          toast.success('Plan saved. The store now sees it.')
          onDone()
        })
      }}
    >
      <label className="text-xs sm:col-span-4">
        <span className={DIALOG_LABEL}>Plan</span>
        <select className={DIALOG_FIELD} value={planCode} onChange={(event) => pick(event.target.value as PlanCode)}>
          {PLAN_CODES.map((code) => (
            <option key={code} value={code} className="bg-neutral-900">{PLANS[code].label} — {PLANS[code].description}</option>
          ))}
        </select>
      </label>
      <label className="text-xs">
        <span className={DIALOG_LABEL}>Monthly ₱</span>
        <input inputMode="decimal" className={DIALOG_FIELD} value={monthly} onChange={(event) => setMonthly(event.target.value)} />
      </label>
      <label className="text-xs">
        <span className={DIALOG_LABEL}>Months per bill</span>
        <input inputMode="numeric" className={DIALOG_FIELD} value={months} onChange={(event) => setMonths(event.target.value)} />
      </label>
      <label className="text-xs">
        <span className={DIALOG_LABEL}>Each bill ₱</span>
        <input inputMode="decimal" className={DIALOG_FIELD} value={cycle} onChange={(event) => setCycle(event.target.value)} />
      </label>
      <label className="text-xs">
        <span className={DIALOG_LABEL}>{needsFirstDue ? 'First bill due on' : 'Next due'}</span>
        {needsFirstDue ? (
          <input type="date" className={DIALOG_FIELD} value={firstDue} onChange={(event) => setFirstDue(event.target.value)} />
        ) : (
          <p className="mt-2 text-sm text-white/70">{formatDayKey(row.bill.dueDayKey as string)}</p>
        )}
      </label>
      <p className="text-xs text-white/45 sm:col-span-3">
        {needsFirstDue
          ? 'No date yet: pick when their first bill is due. Paid time is only ever added by Mark paid or an approved receipt.'
          : 'Their paid-through date stays as it is. Use Mark paid or a receipt to add paid time.'}
      </p>
      <div className="flex justify-end gap-2">
        <button type="button" className={DIALOG_CANCEL_BUTTON} onClick={onDone} disabled={pending}>Cancel</button>
        <button type="submit" className={DIALOG_PRIMARY_BUTTON} disabled={pending}>{pending ? 'Saving…' : 'Save plan'}</button>
      </div>
    </form>
  )
}

function ReceiptReview({ row, links, canEdit }: { row: WorklistRow; links: Record<string, string>; canEdit: boolean }) {
  const [pending, start] = useTransition()
  const [rejecting, setRejecting] = useState<string | null>(null)
  const [reason, setReason] = useState('')

  return (
    <div className="mt-3 space-y-2">
      {row.pendingSubmissions.map((submission) => {
        const late = submission.reviewDueAt < new Date().toISOString()
        const mismatch = row.bill.cyclePricePhp > 0 && submission.amountPhp !== row.bill.cyclePricePhp && submission.amountPhp !== row.bill.amountDuePhp
        return (
          <div key={submission.id} className="rounded-xl border border-sky-400/20 bg-sky-400/[0.05] p-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-semibold text-white">{formatPeso(submission.amountPhp)}</span>
              <span className="text-white/70">{METHOD_LABELS[submission.method] ?? submission.method} · ref {submission.reference}</span>
              <span className="text-white/50">paid {formatDayKey(submission.paidOn)}</span>
              <span className={late ? 'font-semibold text-red-300' : 'text-white/50'}>
                {late ? 'Past the 3-day check' : `Check by ${new Date(submission.reviewDueAt).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}`}
              </span>
              {links[submission.id] && (
                <a className={ACTION} href={links[submission.id]} target="_blank" rel="noreferrer">
                  <FileText className="h-3.5 w-3.5" /> View receipt
                </a>
              )}
            </div>
            {mismatch && (
              <p className="mt-1 text-xs text-amber-300">Their bill is {formatPeso(row.bill.amountDuePhp || row.bill.cyclePricePhp)}. Check the amount before approving.</p>
            )}
            <p className="mt-1 text-xs text-white/45">Match the reference number against the GCash / bank statement before approving.</p>
            {canEdit && rejecting !== submission.id && (
              <div className="mt-2 flex gap-2">
                <button
                  className={ACTION}
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const result = await reviewReceiptAction({ submissionId: submission.id, decision: 'approve' })
                      if (!result.success) return void toast.error(result.error)
                      toast.success(result.data?.periodEnd ? `Approved. Paid through ${formatDayKey(result.data.periodEnd)}.` : 'Approved.')
                    })
                  }
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Approve and mark paid
                </button>
                <button className={ACTION} disabled={pending} onClick={() => setRejecting(submission.id)}>Reject</button>
              </div>
            )}
            {rejecting === submission.id && (
              <form
                className="mt-2 flex flex-wrap items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  start(async () => {
                    const result = await reviewReceiptAction({ submissionId: submission.id, decision: 'reject', reason })
                    if (!result.success) return void toast.error(result.error)
                    toast.success('Rejected. The store sees your reason.')
                    setRejecting(null)
                  })
                }}
              >
                <input className={`${DIALOG_FIELD} mt-0 max-w-md`} placeholder="Why? e.g. reference not found in GCash" value={reason} onChange={(event) => setReason(event.target.value)} />
                <button type="submit" className={DIALOG_PRIMARY_BUTTON} disabled={pending}>Reject receipt</button>
                <button type="button" className={DIALOG_CANCEL_BUTTON} onClick={() => setRejecting(null)}>Cancel</button>
              </form>
            )}
          </div>
        )
      })}
    </div>
  )
}

function StoreCard({ row, team, links, canEdit }: { row: WorklistRow; team: TeamMember[]; links: Record<string, string>; canEdit: boolean }) {
  const [open, setOpen] = useState<'ask' | 'plan' | null>(null)
  const [pending, start] = useTransition()
  const today = manilaToday()

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4" data-testid="worklist-row" data-tenant={row.slug}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/superadmin/tenants/${row.tenantId}`} className="truncate text-base font-semibold text-white hover:underline">{row.name}</Link>
            {row.bill.planLabel && <span className="rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-white/60">{row.bill.planLabel}</span>}
            {!row.hasSubscriptionRow && <span className="rounded-full border border-violet-400/30 px-2 py-0.5 text-[11px] text-violet-300">Never billed</span>}
          </div>
          <p className="mt-1 text-sm text-white/70">
            {statusLine(row)}
            {row.bill.amountDuePhp > 0 && <> · <span className="font-semibold text-white">{formatPeso(row.bill.amountDuePhp)}</span>{row.bill.billsOwed > 1 ? ` (${row.bill.billsOwed} bills)` : ''}</>}
          </p>
          <p className="mt-1 text-xs text-white/50">
            {row.orders30d === null ? 'Orders unknown' : `${row.orders30d.toLocaleString()} orders in 30 days`}
            {' · '}
            {row.paymentCount === 0 ? 'Never paid' : `Last paid ${new Date(row.lastPaidAt as string).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })}`}
            {row.contactPhone && <> · {row.contactPhone}</>}
            {row.contactEmail && <> · {row.contactEmail}</>}
          </p>
          {row.lastContact && (
            <p className={`mt-1 text-xs ${row.askedToday ? 'text-amber-300' : 'text-white/55'}`}>
              {row.askedToday ? 'Asked today' : `Asked ${new Date(row.lastContact.createdAt).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}`}
              {row.lastContact.staffName ? ` by ${row.lastContact.staffName}` : ''} via {row.lastContact.channel}
              {row.lastContact.note ? ` — “${row.lastContact.note}”` : ''}
              {row.promisedOn && <> · {row.promisedOn < today ? 'missed promise' : 'promised'} {formatDayKey(row.promisedOn)}</>}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-white/60">
            <UserRound className="h-3.5 w-3.5" />
            <select
              aria-label="Who asks this store"
              className="rounded-lg border border-white/15 bg-white/[0.04] px-2 py-1.5 text-xs text-white disabled:opacity-60"
              value={row.collectorUserId ?? ''}
              disabled={!canEdit || pending || !row.hasSubscriptionRow}
              onChange={(event) =>
                start(async () => {
                  const result = await assignCollectorAction(row.tenantId, event.target.value || null)
                  if (!result.success) toast.error(result.error)
                })
              }
            >
              <option value="" className="bg-neutral-900">Nobody yet</option>
              {team.map((member) => (
                <option key={member.userId} value={member.userId} className="bg-neutral-900">{member.name}</option>
              ))}
            </select>
          </label>
          <button className={ACTION} onClick={() => setOpen(open === 'ask' ? null : 'ask')}>
            <MessageSquarePlus className="h-3.5 w-3.5" /> Log ask
          </button>
          <button
            className={ACTION}
            onClick={async () => {
              await navigator.clipboard.writeText(askMessage(row)).catch(() => undefined)
              toast.success('Message copied. Paste it in Messenger.')
            }}
          >
            <Copy className="h-3.5 w-3.5" /> Copy message
          </button>
          {canEdit && (
            <button className={ACTION} onClick={() => setOpen(open === 'plan' ? null : 'plan')}>
              {row.bill.planCode ? 'Change plan' : 'Set plan'}
            </button>
          )}
        </div>
      </div>
      {row.pendingSubmissions.length > 0 && <ReceiptReview row={row} links={links} canEdit={canEdit} />}
      {open === 'ask' && <LogAskForm row={row} onDone={() => setOpen(null)} />}
      {open === 'plan' && <SetPlanForm row={row} onDone={() => setOpen(null)} />}
    </div>
  )
}

export function WhoToAsk({
  worklist,
  team,
  receiptLinks,
  canEdit,
  view,
}: {
  worklist: Worklist
  team: TeamMember[]
  receiptLinks: Record<string, string>
  canEdit: boolean
  view: 'mine' | 'all'
}) {
  const count = (group: string) => worklist.groups.find((entry) => entry.group === group)?.rows.length ?? 0

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="To collect now" value={formatPeso(worklist.owedPhp)} hint="Ask now, promised, missed and receipts" />
        <KpiCard label="Receipts to check" value={count('review')} hint="Within 3 days of upload" />
        <KpiCard label="Not asked this week" value={worklist.unaskedThisWeek} hint="Late stores nobody contacted in 7 days" />
        <KpiCard label="Plan not set" value={count('set_plan')} hint="Trading or signed up, no plan confirmed" />
      </div>

      <div className="flex gap-2">
        {(['all', 'mine'] as const).map((option) => (
          <Link
            key={option}
            href={option === 'mine' ? '?view=mine' : '?'}
            className={`rounded-full px-4 py-1.5 text-sm font-medium ${view === option ? 'bg-white text-black' : 'border border-white/15 text-white/70 hover:text-white'}`}
          >
            {option === 'mine' ? 'Mine' : 'Everyone'}
          </Link>
        ))}
      </div>

      {worklist.groups.map(({ group, label, rows }) =>
        rows.length === 0 ? null : group === 'dormant' ? (
          <details key={group} className="group">
            <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-white/55">
              <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
              {label} ({rows.length}) — no orders in 30 days
            </summary>
            <div className="mt-3 space-y-3">
              {rows.map((row) => <StoreCard key={row.tenantId} row={row} team={team} links={receiptLinks} canEdit={canEdit} />)}
            </div>
          </details>
        ) : (
          <section key={group} className="space-y-3" data-testid={`worklist-group-${group}`}>
            <h2 className={`text-sm font-bold uppercase tracking-wide ${GROUP_INK[group]}`}>{label} ({rows.length})</h2>
            {rows.map((row) => <StoreCard key={row.tenantId} row={row} team={team} links={receiptLinks} canEdit={canEdit} />)}
          </section>
        )
      )}

      {worklist.groups.every((group) => group.rows.length === 0) && (
        <Panel>
          <p className="text-sm text-white/60">{view === 'mine' ? 'No stores are assigned to you yet.' : 'Nobody to ask right now.'}</p>
        </Panel>
      )}
      <p className="text-xs text-white/40">{worklist.settledCount} stores are paid up and not listed.</p>
    </div>
  )
}
