/**
 * Builds <evidence>/qa/report.html from the jsonl the passes wrote:
 *   scenarios.jsonl — "what happens if…": before → after per surface, expected, ✓/✗
 *   pages.jsonl     — every screen × role × device: outcome, problems, screenshot, buttons
 *   findings.jsonl  — every problem, one line each
 *
 * Runs as Playwright's globalTeardown, and standalone:
 *   EVIDENCE=test-results/verify/<run> npx tsx tests/e2e/qa-store/report.ts
 */
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join, relative } from 'path'

interface Check {
  surface: string
  measure: string
  before: string
  after: string
  expected: string
  pass: boolean
  note?: boolean
}

interface ScenarioRow {
  id: string
  title: string
  story: string
  checks: Check[]
}

interface ClickRow {
  label: string
  outcome: string
  detail?: string
}

interface PageRow {
  role: string
  project: string
  path: string
  outcome: string
  expected?: string
  detail?: string
  ms?: number
  problems?: string[]
  shot?: string
  clicks?: ClickRow[]
}

function readJsonl<T>(file: string): T[] {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T)
}

const esc = (text: unknown) => String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export function buildReport(evidence: string): string | null {
  const dir = join(evidence, 'qa')
  const scenarios = readJsonl<ScenarioRow>(join(dir, 'scenarios.jsonl'))
  // Keep the latest row per scenario id / page key (a re-run appends).
  const latestScenario = [...new Map(scenarios.map((row) => [row.id, row])).values()]
  const pages = [...new Map(readJsonl<PageRow>(join(dir, 'pages.jsonl')).map((row) => [`${row.role}|${row.project}|${row.path}`, row])).values()]
  if (!latestScenario.length && !pages.length) return null

  const scenarioFails = latestScenario.reduce((sum, row) => sum + row.checks.filter((check) => !check.pass).length, 0)
  const disconnects = [...new Set(latestScenario.flatMap((row) => row.checks.filter((check) => check.note).map((check) => check.measure)))]
  const pageFails = pages.filter((row) => row.problems?.length)
  const clickRows = pages.flatMap((row) => (row.clicks ?? []).map((click) => ({ ...click, page: row.path, role: row.role, project: row.project })))
  const clickErrors = clickRows.filter((click) => click.outcome === 'error')
  const deadClicks = clickRows.filter((click) => click.outcome === 'no-visible-change')
  const skippedClicks = clickRows.filter((click) => click.outcome === 'skipped')
  const skippedPages = pages.filter((row) => row.outcome === 'skipped')
  const img = (file?: string) => (file ? `<a href="${esc(relative(dir, file))}"><img loading="lazy" src="${esc(relative(dir, file))}" alt=""></a>` : '')

  const scenarioHtml = latestScenario
    .map(
      (row) => `
    <section class="card ${row.checks.every((check) => check.pass) ? 'pass' : 'fail'}">
      <h3><span class="badge">${row.checks.every((check) => check.pass) ? 'pass' : `${row.checks.filter((check) => !check.pass).length} wrong`}</span>${esc(row.id)} · ${esc(row.title)}</h3>
      <p class="story">${esc(row.story)}</p>
      <table><thead><tr><th></th><th>Where</th><th>What</th><th>Before</th><th>After</th><th>Expected</th></tr></thead><tbody>
      ${row.checks.map((check) => `<tr class="${check.note ? 'warn' : check.pass ? 'ok' : 'bad'}"><td>${check.note ? '!' : check.pass ? '✓' : '✗'}</td><td>${esc(check.surface)}</td><td>${esc(check.measure)}</td><td>${esc(check.before)}</td><td>${esc(check.after)}</td><td>${esc(check.expected)}</td></tr>`).join('')}
      </tbody></table>
    </section>`,
    )
    .join('')

  const roles = [...new Set(pages.map((row) => row.role))]
  const paths = [...new Set(pages.map((row) => row.path))].sort()
  const cell = (row?: PageRow) => {
    if (!row) return '<td class="na">–</td>'
    if (row.outcome === 'skipped') return `<td class="skip" title="${esc(row.detail)}">skip</td>`
    const bad = row.problems?.length
    const label = row.outcome === 'ok' ? 'ok' : row.outcome.replace('denied:', 'denied ')
    const clicks = row.clicks?.length ? ` · ${row.clicks.filter((click) => click.outcome !== 'skipped').length}🖱` : ''
    return `<td class="${bad ? 'bad' : row.outcome === 'ok' ? 'ok' : 'deny'}" title="${esc((row.problems ?? []).join('\n'))}">${row.shot ? `<a href="${esc(relative(dir, row.shot))}">${esc(label)}</a>` : esc(label)}${clicks}</td>`
  }
  const grid = `<table class="grid"><thead><tr><th>Screen</th>${roles.map((role) => `<th>${esc(role)}<br><small>phone · desktop</small></th>`).join('')}</tr></thead><tbody>
    ${paths
      .map((path) => `<tr><td class="path">${esc(path)}</td>${roles.map((role) => {
        const phone = pages.find((row) => row.path === path && row.role === role && row.project === 'phone')
        const desktop = pages.find((row) => row.path === path && row.role === role && row.project === 'desktop')
        return `<td class="pair"><table><tr>${cell(phone)}${cell(desktop)}</tr></table></td>`
      }).join('')}</tr>`)
      .join('')}
  </tbody></table>`

  const problemList = pageFails
    .map((row) => `<li><b>${esc(row.role)} · ${esc(row.project)} · ${esc(row.path)}</b><ul>${(row.problems ?? []).map((problem) => `<li>${esc(problem)}</li>`).join('')}</ul>${img(row.shot)}</li>`)
    .join('')

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>QA full pass</title>
<style>
:root{--bg:#fafaf9;--fg:#1c1917;--muted:#78716c;--card:#fff;--line:#e7e5e4;--ok:#15803d;--okbg:#f0fdf4;--bad:#b91c1c;--badbg:#fef2f2;--warn:#a16207;--warnbg:#fefce8}
@media (prefers-color-scheme:dark){:root{--bg:#1c1917;--fg:#f5f5f4;--muted:#a8a29e;--card:#292524;--line:#44403c;--ok:#4ade80;--okbg:#052e16;--bad:#f87171;--badbg:#450a0a;--warn:#facc15;--warnbg:#422006}}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,-apple-system,sans-serif;padding:16px}
main{max-width:1200px;margin:0 auto}h1{font-size:22px;margin:4px 0}h2{margin-top:32px;font-size:18px}h3{margin:0 0 4px;font-size:15px}
.kpis{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}.kpi{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-width:120px}.kpi b{display:block;font-size:22px}
.kpi.bad b{color:var(--bad)}.kpi.ok b{color:var(--ok)}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px;margin:10px 0;overflow-x:auto}.card.fail{border-color:var(--bad)}.badge{display:inline-block;font-size:12px;font-weight:600;padding:1px 8px;border-radius:999px;margin-right:6px;background:var(--okbg);color:var(--ok)}.fail .badge{background:var(--badbg);color:var(--bad)}
.story{color:var(--muted);margin:0 0 8px}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:4px 8px;border-bottom:1px solid var(--line);vertical-align:top}
tr.bad td{background:var(--badbg)}tr.warn td{background:var(--warnbg)}tr.warn td:first-child{color:var(--warn);font-weight:700}tr.ok td:first-child{color:var(--ok)}tr.bad td:first-child{color:var(--bad);font-weight:700}
.gridwrap{overflow-x:auto}.grid td.path{font-family:ui-monospace,monospace;font-size:12px;white-space:nowrap}.grid td.pair{padding:0}.grid td.pair table td{border:0;font-size:12px;white-space:nowrap}
td.ok{color:var(--ok)}td.bad{background:var(--badbg);color:var(--bad);font-weight:600}td.deny{color:var(--muted)}td.skip,td.na{color:var(--muted)}
a{color:inherit}img{max-width:260px;display:block;margin:6px 0;border:1px solid var(--line);border-radius:6px}ul{padding-left:18px}
</style></head><body><main>
<h1>QA full pass</h1><p class="story">Evidence: ${esc(evidence)} · built ${esc(new Date().toISOString())}</p>
<div class="kpis">
<div class="kpi ${scenarioFails ? 'bad' : 'ok'}"><b>${latestScenario.length}</b>scenarios · ${scenarioFails} mismatches</div>
<div class="kpi ${pageFails.length ? 'bad' : 'ok'}"><b>${pages.filter((row) => row.outcome !== 'skipped').length}</b>screen visits · ${pageFails.length} with problems</div>
<div class="kpi ${clickErrors.length ? 'bad' : 'ok'}"><b>${clickRows.length - skippedClicks.length}</b>buttons clicked · ${clickErrors.length} broke</div>
<div class="kpi"><b>${deadClicks.length}</b>clicks with no visible change</div>
<div class="kpi"><b>${disconnects.length}</b>things that look disconnected</div>
<div class="kpi"><b>${skippedClicks.length + skippedPages.length}</b>skipped (listed below)</div>
</div>
<h2>What happens if… (scenarios)</h2><p class="story">✓ = moved as the rule says · ✗ = a screen or number is wrong · ! = correct by its own definition, but an owner reading the screens side by side would think they don't match.</p>${scenarioHtml || '<p class="story">No scenario pass in this run.</p>'}
<h2>Problems on screens</h2>${problemList ? `<ul>${problemList}</ul>` : '<p class="story">None.</p>'}
<h2>Buttons that broke</h2>${clickErrors.length ? `<table><tr><th>Screen</th><th>Who</th><th>Button</th><th>What happened</th></tr>${clickErrors.map((click) => `<tr class="bad"><td>${esc(click.page)}</td><td>${esc(click.role)} · ${esc(click.project)}</td><td>${esc(click.label)}</td><td>${esc(click.detail)}</td></tr>`).join('')}</table>` : '<p class="story">None.</p>'}
<h2>Every screen × role</h2><p class="story">ok = opened · denied = refused by the permission registry (expected) · red = a problem (hover for detail). Click a cell for its screenshot.</p><div class="gridwrap">${grid}</div>
<h2>Clicks with no visible change</h2><p class="story">Not failures: review once — a real dead button, or one that only works with data the store doesn't have.</p>
<table>${deadClicks.map((click) => `<tr><td>${esc(click.page)}</td><td>${esc(click.role)} · ${esc(click.project)}</td><td>${esc(click.label)}</td></tr>`).join('')}</table>
<h2>Skipped</h2><table>${skippedPages.map((row) => `<tr><td>${esc(row.path)}</td><td>page</td><td>${esc(row.detail)}</td></tr>`).join('')}${[...new Map(skippedClicks.map((click) => [`${click.page}|${click.label}`, click])).values()].map((click) => `<tr><td>${esc(click.page)}</td><td>${esc(click.label)}</td><td>${esc(click.detail)}</td></tr>`).join('')}</table>
</main></body></html>`
  const out = join(dir, 'report.html')
  writeFileSync(out, html)
  return out
}

export default async function globalTeardown() {
  const evidence = process.env.EVIDENCE
  if (!evidence) return
  const out = buildReport(evidence)
  if (out) console.log(`\nQA report: ${out}`)
}

if (require.main === module) {
  const out = process.env.EVIDENCE ? buildReport(process.env.EVIDENCE) : null
  console.log(out ? `QA report: ${out}` : 'Nothing to report (set EVIDENCE=<run dir>)')
}
