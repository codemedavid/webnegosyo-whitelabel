import type { SupabaseClient } from '@supabase/supabase-js'

export type FakeRow = Record<string, unknown>

/**
 * PostgREST's `max-rows` on the platform project: one response never carries
 * more rows than this, whatever range was asked for, and says nothing about
 * the rest. A reader that does not page sums a truncated window silently.
 */
export const PLATFORM_MAX_ROWS = 1000

export interface FakeSupabaseOptions {
  /** Rows per response. Defaults to the platform's cap. */
  maxRows?: number
  /**
   * Tables whose UPDATE and DELETE row-level security refuses. A refusal is
   * silent, as on the platform: no error, zero rows, the table unchanged.
   */
  refuseWrites?: readonly string[]
}

/** One settled UPDATE or DELETE, for tests that check what was written. */
export interface FakeWrite {
  table: string
  kind: 'update' | 'delete'
  /** The values an update set. */
  patch?: FakeRow
  /** Rows actually changed: zero for a refusal or a filter that matched nothing. */
  changed: number
}

/** One settled request, for tests that count pages or check their windows. */
export interface FakeRequest {
  table: string
  from: number
  to: number | null
  returned: number
}

interface SelectOptions {
  count?: 'exact' | 'planned' | 'estimated'
  head?: boolean
}

interface WriteOptions {
  count?: 'exact' | 'planned' | 'estimated'
}

interface Mutation {
  kind: 'update' | 'delete'
  patch?: FakeRow
  options: WriteOptions
  /** `.select()` after the write: the changed rows come back. */
  returning: boolean
}

interface Ordering {
  column: string
  ascending: boolean
  nullsFirst: boolean
}

type Predicate = (row: FakeRow) => boolean

/** Numbers compare as numbers; everything else (ISO instants included) as text. */
function compare(left: unknown, right: unknown): number {
  if (typeof left === 'number' && typeof right === 'number') return left - right
  return String(left).localeCompare(String(right))
}

function isNullish(value: unknown): boolean {
  return value === null || value === undefined
}

/** PostgREST list syntax: `(a,b,"c d")`. */
function parseList(list: string): string[] {
  return list
    .replace(/^\(|\)$/g, '')
    .split(',')
    .map((value) => value.trim().replace(/^"|"$/g, ''))
    .filter((value) => value.length > 0)
}

function negatable(column: string, operator: string, value: unknown): Predicate {
  if (operator === 'in' && typeof value === 'string') {
    const values = parseList(value)
    return (row) => values.includes(String(row[column]))
  }
  if (operator === 'is' && value === null) return (row) => isNullish(row[column])
  if (operator === 'eq') return (row) => row[column] === value
  throw new Error(`fakeSupabaseTables: not(${column}, ${operator}) is not modelled; add it before relying on it`)
}

/** Split a PostgREST `or` list on top-level commas, keeping quoted values whole. */
function splitOrList(filter: string): string[] {
  const parts: string[] = []
  let current = ''
  let isQuoted = false
  for (const char of filter) {
    if (char === '"') isQuoted = !isQuoted
    if (char === ',' && !isQuoted) {
      parts.push(current)
      current = ''
    } else {
      current += char
    }
  }
  parts.push(current)
  return parts
}

/**
 * One `or` clause (`column.op.value`) for the operators readers here use:
 * eq, neq, is.null, not.is.null, ilike. Anything else returns null and the
 * whole `or` is ignored, as before.
 */
function orClause(clause: string): Predicate | null {
  const match = /^([a-z_][a-z0-9_]*)\.(not\.is|is|eq|neq|ilike)\.(.*)$/i.exec(clause.trim())
  if (!match) return null
  const [, column, operator, raw] = match
  const value = raw.replace(/^"|"$/g, '')
  switch (operator) {
    case 'is':
      return value === 'null' ? (row) => isNullish(row[column]) : null
    case 'not.is':
      return value === 'null' ? (row) => !isNullish(row[column]) : null
    // PostgREST compares text: a NULL never equals or differs from anything.
    case 'eq':
      return (row) => !isNullish(row[column]) && String(row[column]) === value
    case 'neq':
      return (row) => !isNullish(row[column]) && String(row[column]) !== value
    case 'ilike': {
      const pattern = new RegExp(`^${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`, 'i')
      return (row) => !isNullish(row[column]) && pattern.test(String(row[column]))
    }
    default:
      return null
  }
}

function sortRows(rows: readonly FakeRow[], orderings: readonly Ordering[]): FakeRow[] {
  return [...rows].sort((a, b) => {
    for (const { column, ascending, nullsFirst } of orderings) {
      const left = a[column]
      const right = b[column]
      if (isNullish(left) || isNullish(right)) {
        if (isNullish(left) && isNullish(right)) continue
        return isNullish(left) === nullsFirst ? -1 : 1
      }
      const order = compare(left, right)
      if (order !== 0) return ascending ? order : -order
    }
    return 0
  })
}

/** `child(col, col)` in a select list: a PostgREST embed. */
const EMBED_PATTERN = /^([a-z_][a-z0-9_]*)\((.*)\)$/i

/** Split a select list at top-level commas, keeping `child(a, b)` embeds whole. */
function splitSelect(columns: string): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (const character of columns) {
    if (character === '(') depth++
    if (character === ')') depth--
    if (character === ',' && depth === 0) {
      parts.push(current.trim())
      current = ''
    } else {
      current += character
    }
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

/**
 * An in-memory stand-in for a Supabase client: enough of the query builder to
 * run real repository and report readers.
 *
 * - Every response is capped at `maxRows` (default: the platform's 1000), so a
 *   reader that forgets to page fails here as it fails in production.
 * - `order`, `range` and `limit` apply when the query settles, in PostgREST's
 *   order (filter → sort → window → cap), whatever order they were chained in.
 * - Only selected columns come back, so a column the code forgets to select
 *   shows up as a missing field rather than passing silently.
 * - A `child(col, …)` embed returns the child rows whose `<singular parent>_id`
 *   is the row's `id` (`orders` → `order_items.order_id`), uncapped like
 *   PostgREST; a failure seeded for the child fails the parent request.
 * - `or()` applies simple clauses (eq, neq, is.null, not.is.null, ilike); an
 *   `or` with anything else (nested `and(...)`, other operators) is ignored, so
 *   seed only rows that filter would keep. A `not()` operator that is not
 *   modelled throws instead of matching nothing.
 * - `update()` and `delete()` change the fake's own copy of a table (never the
 *   seeded rows) and answer like PostgREST: the changed rows after `.select()`,
 *   a count after `{ count: 'exact' }`, otherwise nothing (status 204). A table
 *   in `refuseWrites` changes nothing and reports no error, like a write
 *   row-level security turned away.
 */
export function fakeSupabaseTables(
  /** Seeded rows per table. Typed rows (interfaces) are accepted as they are. */
  tables: Record<string, ReadonlyArray<object>>,
  failures: Record<string, string> = {},
  { maxRows = PLATFORM_MAX_ROWS, refuseWrites = [] }: FakeSupabaseOptions = {},
) {
  const seen: string[] = []
  const requests: FakeRequest[] = []
  const writes: FakeWrite[] = []
  /** A table's rows once something wrote to it; until then the seeded rows are read as they are. */
  const written: Record<string, FakeRow[]> = {}

  const rowsOf = (table: string): ReadonlyArray<FakeRow> => written[table] ?? ((tables[table] ?? []) as ReadonlyArray<FakeRow>)

  function build(table: string) {
    const predicates: Predicate[] = []
    const orderings: Ordering[] = []
    let selected: string[] | null = null
    let embeds: Array<{ table: string; columns: string[] }> = []
    let selectOptions: SelectOptions = {}
    let window: { from: number; to: number | null } = { from: 0, to: null }
    let mutation: Mutation | null = null

    const where = (predicate: Predicate) => {
      predicates.push(predicate)
      return query
    }

    const query = {
      select(columns = '*', options: SelectOptions = {}) {
        const list = splitSelect(columns)
        embeds = list.flatMap((column) => {
          const embed = EMBED_PATTERN.exec(column)
          return embed ? [{ table: embed[1], columns: splitSelect(embed[2]) }] : []
        })
        const plain = list.filter((column) => !EMBED_PATTERN.test(column))
        selected = plain.includes('*') ? null : plain
        selectOptions = options
        if (mutation) mutation.returning = true
        return query
      },
      update(patch: FakeRow, options: WriteOptions = {}) {
        mutation = { kind: 'update', patch, options, returning: false }
        return query
      },
      delete(options: WriteOptions = {}) {
        mutation = { kind: 'delete', options, returning: false }
        return query
      },
      eq: (column: string, value: unknown) => where((row) => row[column] === value),
      neq: (column: string, value: unknown) => where((row) => row[column] !== value),
      gt: (column: string, value: unknown) => where((row) => !isNullish(row[column]) && compare(row[column], value) > 0),
      gte: (column: string, value: unknown) => where((row) => !isNullish(row[column]) && compare(row[column], value) >= 0),
      lt: (column: string, value: unknown) => where((row) => !isNullish(row[column]) && compare(row[column], value) < 0),
      lte: (column: string, value: unknown) => where((row) => !isNullish(row[column]) && compare(row[column], value) <= 0),
      in: (column: string, values: readonly unknown[]) => where((row) => values.includes(row[column] as never)),
      is: (column: string, value: null | boolean) =>
        where((row) => (value === null ? isNullish(row[column]) : row[column] === value)),
      not(column: string, operator: string, value: unknown) {
        const matches = negatable(column, operator, value)
        return where((row) => !matches(row))
      },
      or(filter: string) {
        const clauses = splitOrList(filter).map(orClause)
        if (clauses.some((clause) => clause === null)) return query
        return where((row) => clauses.some((clause) => clause!(row)))
      },
      order(column: string, options: { ascending?: boolean; nullsFirst?: boolean } = {}) {
        const ascending = options.ascending !== false
        orderings.push({ column, ascending, nullsFirst: options.nullsFirst ?? !ascending })
        return query
      },
      range(from: number, to: number) {
        window = { from, to }
        return query
      },
      limit(count: number) {
        window = { from: window.from, to: window.from + count - 1 }
        return query
      },
      async maybeSingle() {
        const result = await settle()
        return { ...result, data: result.data?.[0] ?? null }
      },
      async single() {
        const result = await settle()
        if (result.error) return { ...result, data: null }
        if (result.data?.length !== 1) {
          return { data: null, error: { message: `JSON object requested, ${result.data?.length ?? 0} rows returned` }, count: null }
        }
        return { ...result, data: result.data[0] }
      },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => settle().then(resolve, reject),
    }

    const project = (row: FakeRow): FakeRow => {
      const own =
        selected === null
          ? { ...row }
          : Object.fromEntries(selected.filter((column) => column in row).map((column) => [column, row[column]]))
      for (const embed of embeds) own[embed.table] = embeddedRows(table, row, embed)
      return own
    }

    /** A child table embedded over `<child>.<singular parent>_id`; never capped, like PostgREST. */
    const embeddedRows = (parent: string, row: FakeRow, embed: { table: string; columns: string[] }): FakeRow[] => {
      const foreignKey = `${parent.replace(/s$/, '')}_id`
      return rowsOf(embed.table)
        .filter((child) => child[foreignKey] === row.id)
        .map((child) => Object.fromEntries(embed.columns.filter((column) => column in child).map((column) => [column, child[column]])))
    }

    function settleWrite({ kind, patch, options, returning }: Mutation) {
      const matches = (row: FakeRow) => predicates.every((predicate) => predicate(row))
      const targets = refuseWrites.includes(table) ? [] : rowsOf(table).filter(matches)
      if (targets.length > 0) {
        const current = (written[table] ??= rowsOf(table).map((row) => ({ ...row })))
        written[table] =
          kind === 'delete' ? current.filter((row) => !matches(row)) : current.map((row) => (matches(row) ? { ...row, ...patch } : row))
      }
      const changed = kind === 'delete' ? targets : targets.map((row) => ({ ...row, ...patch }))
      writes.push({ table, kind, ...(patch ? { patch } : {}), changed: changed.length })

      return {
        data: (returning ? changed.map(project) : null) as FakeRow[] | null,
        error: null as { message: string } | null,
        count: options.count ? changed.length : null,
        status: returning ? 200 : 204,
      }
    }

    async function settle() {
      seen.push(table)
      // An embedded table that fails fails the whole request, as it does in PostgREST.
      const failure = failures[table] ?? embeds.map((embed) => failures[embed.table]).find(Boolean)
      if (failure) {
        requests.push({ table, ...window, returned: 0 })
        return { data: null as FakeRow[] | null, error: { message: failure } as { message: string } | null, count: null as number | null }
      }

      if (mutation) return settleWrite(mutation)

      const matching = sortRows(
        rowsOf(table).filter((row) => predicates.every((predicate) => predicate(row))),
        orderings,
      )
      const asked = window.to === null ? Infinity : window.to - window.from + 1
      const page = matching.slice(window.from, window.from + Math.min(asked, maxRows))
      const projected = page.map(project)
      requests.push({ table, ...window, returned: selectOptions.head ? 0 : projected.length })

      return {
        data: (selectOptions.head ? null : projected) as FakeRow[] | null,
        error: null as { message: string } | null,
        count: selectOptions.count ? matching.length : null,
      }
    }

    return query
  }

  return {
    client: { from: (table: string) => build(table) } as unknown as SupabaseClient,
    seen,
    requests,
    writes,
  }
}
