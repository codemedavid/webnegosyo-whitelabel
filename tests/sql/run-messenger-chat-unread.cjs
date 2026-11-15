// Unread chats (20261115120822) in PGlite over the chat log (20261111224021)
// and reply-from-app (20261115073959), as the role that really runs each query.
// Every read/write asserts rows or the SQLSTATE: RLS refusals are silent.
//
//   - the webhook (service role) records when the customer last wrote; the
//     badge counts chats whose customer wrote after the team last read them,
//     only the chats the orders rule lets the caller read, only the last 7 days
//   - messenger_mark_chat_read: one row for a chat the caller may read, nothing
//     (NULL) for any other; the store's read time only moves forward
//   - staff never write the columns directly, never read message_alert_at
//   - messenger_chats returns both readable columns, still as the caller
//   - the migration runs twice (idempotent)
const { PGlite } = require('@electric-sql/pglite')
const assert = require('node:assert/strict')
const { installPlatformAuth, as, asAnon, reset, readMigration } = require('./lib/platform-auth.cjs')
const { STUB_SCHEMA, SEED, U, T_A, T_B } = require('./run-messenger-automations.cjs')
const { ORDERS, S, BRANCH_ORDERS, chatLogMigration } = require('./run-messenger-chat-log.cjs')

let checks = 0
function eq(actual, expected, message) {
  checks += 1
  assert.deepEqual(actual, expected, message)
}
async function refused(promise, code, message) {
  checks += 1
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `${message}: expected SQLSTATE ${code}, got ${error.code} (${error.message})`)
    return true
  }, message)
}
const rows = async (db, sql, params = []) => (await db.query(sql, params)).rows
const unread = async (db, tenant = T_A) => (await rows(db, 'select public.messenger_unread_chats($1) as n', [tenant]))[0].n

async function seed(db) {
  await as(db, 'service_role', null)
  // a1 and a2: the customer wrote 5 / 10 minutes ago. a3: wrote 8 days ago (too old to count). b1: another store.
  for (const [id, tenant, psid, minutesAgo] of [[S.a1, T_A, 'pA1', 5], [S.a2, T_A, 'pA2', 10], [S.a3, T_A, 'pA3', 8 * 24 * 60], [S.b1, T_B, 'pB1', 20]]) {
    await db.query(`insert into messenger_sessions (id, tenant_id, psid, first_name, last_message_at, last_message_preview, last_customer_message_at)
      values ($1, $2, $3, 'Juan', now() - ($4 || ' minutes')::interval, 'pa order po', now() - ($4 || ' minutes')::interval)`,
    [id, tenant, psid, String(minutesAgo)])
  }
}

async function checkBadge(db) {
  for (const [uid, label, expected] of [
    [U.owner, 'owner', 2],
    [U.ordersOnly, 'staff with orders/pos', 2],
    [BRANCH_ORDERS, 'branch A1 account', 1],
    [U.settings, 'staff without an order key', 0],
    [U.ownerB, "another store's owner", 0],
  ]) {
    await as(db, 'authenticated', uid)
    eq(await unread(db), expected, `${label}: unread chats = only the chats it may read, last 7 days`)
  }
  await as(db, 'authenticated', U.ownerB)
  eq(await unread(db, T_B), 1, "another store's owner counts its own chat")
  await asAnon(db)
  await refused(db.query('select public.messenger_unread_chats($1)', [T_A]), '42501', 'anon cannot count chats')
}

async function checkMarkRead(db) {
  await as(db, 'authenticated', U.settings)
  eq((await rows(db, 'select public.messenger_mark_chat_read($1) as at', [S.a1]))[0].at, null, 'staff without an order key mark nothing')
  await as(db, 'authenticated', U.ownerB)
  eq((await rows(db, 'select public.messenger_mark_chat_read($1) as at', [S.a1]))[0].at, null, "another store's owner marks nothing")
  await as(db, 'authenticated', BRANCH_ORDERS)
  eq((await rows(db, 'select public.messenger_mark_chat_read($1) as at', [S.a2]))[0].at, null, "a branch account can't mark another branch's chat")
  await as(db, 'service_role', null)
  eq(await rows(db, 'select id from messenger_sessions where staff_read_at is not null'), [], '…so nothing was written by any refusal')

  await as(db, 'authenticated', U.ordersOnly)
  const marked = (await rows(db, 'select public.messenger_mark_chat_read($1) as at', [S.a1]))[0].at
  checks += 1
  assert.ok(marked instanceof Date, 'staff who may read the chat mark it read (server time returned)')
  eq(await unread(db), 1, 'read by one person = read for the whole store')
  await as(db, 'authenticated', U.owner)
  eq(await unread(db), 1, "…the owner's badge drops too")

  // The read time never moves backwards (a phone with an old clock, a late call).
  await as(db, 'service_role', null)
  await db.query("update messenger_sessions set staff_read_at = now() + interval '1 hour' where id = $1", [S.a1])
  await as(db, 'authenticated', U.owner)
  const again = (await rows(db, 'select public.messenger_mark_chat_read($1) as at', [S.a1]))[0].at
  await as(db, 'service_role', null)
  const stored = (await rows(db, 'select staff_read_at from messenger_sessions where id = $1', [S.a1]))[0].staff_read_at
  eq(again.getTime(), stored.getTime(), 'the returned time is the stored one')
  checks += 1
  assert.ok(stored.getTime() > Date.now() + 30 * 60 * 1000, 'a later read time is kept (forward only)')

  // A new message after the read counts again.
  await db.query("update messenger_sessions set staff_read_at = now() - interval '1 minute', last_customer_message_at = now() where id = $1", [S.a1])
  await as(db, 'authenticated', U.owner)
  eq(await unread(db), 2, 'a customer writing after the read makes the chat unread again')

  await refused(db.query('update messenger_sessions set staff_read_at = now() where id = $1', [S.a2]), '42501', 'staff never write the read time directly')
  await refused(db.query('update messenger_sessions set last_customer_message_at = null where id = $1', [S.a2]), '42501', '…nor when the customer wrote')
  await refused(db.query('select message_alert_at from messenger_sessions'), '42501', 'the push claim is service-only')
  await refused(db.query('select * from messenger_sessions'), '42501', '…so select * is still refused')
  eq((await rows(db, 'select psid, last_customer_message_at is not null as wrote, staff_read_at is not null as read from messenger_sessions order by psid')),
    [{ psid: 'pA1', wrote: true, read: true }, { psid: 'pA2', wrote: true, read: false }, { psid: 'pA3', wrote: true, read: false }],
    'the owner reads both new columns on its own chats')

  await asAnon(db)
  await refused(db.query('select public.messenger_mark_chat_read($1)', [S.a1]), '42501', 'anon cannot mark a chat read')
}

async function checkChatList(db) {
  await as(db, 'authenticated', U.owner)
  const list = await rows(db, 'select session_id, last_customer_message_at is not null as wrote, staff_read_at is not null as read from public.messenger_chats($1)', [T_A])
  eq(list, [
    { session_id: S.a1, wrote: true, read: true },
    { session_id: S.a2, wrote: true, read: false },
    { session_id: S.a3, wrote: true, read: false },
  ], 'the chats list carries when the customer wrote and when the team read it')
  await as(db, 'authenticated', BRANCH_ORDERS)
  eq((await rows(db, 'select session_id from public.messenger_chats($1)', [T_A])).map((row) => row.session_id), [S.a1],
    'a branch account still lists only its branch chats')
  await as(db, 'authenticated', U.ownerB)
  eq(await rows(db, 'select session_id from public.messenger_chats($1)', [T_A]), [], "another store's owner lists nothing")

  // Waiting chats, however old their last message: longest wait first.
  await as(db, 'service_role', null)
  await db.query("update messenger_sessions set needs_reply_since = now() - interval '5 minutes' where id = $1", [S.a1])
  await db.query("update messenger_sessions set needs_reply_since = now() - interval '2 hours' where id = $1", [S.a3])
  await as(db, 'authenticated', U.owner)
  eq((await rows(db, 'select session_id from public.messenger_chats($1, 1, null, true)', [T_A])).map((row) => row.session_id), [S.a3],
    'waiting only: the longest wait comes first even though its last message is the oldest')
  eq((await rows(db, 'select session_id from public.messenger_chats($1, 30, null, true)', [T_A])).map((row) => row.session_id), [S.a3, S.a1],
    '…and only chats that wait')
  eq((await rows(db, 'select session_id from public.messenger_chats(p_tenant_id => $1, p_limit => 30, p_before => null)', [T_A])).map((row) => row.session_id),
    [S.a1, S.a2, S.a3], 'the three-argument call of app 1.0.21 still lists newest first')
  await as(db, 'authenticated', BRANCH_ORDERS)
  eq((await rows(db, 'select session_id from public.messenger_chats($1, 30, null, true)', [T_A])).map((row) => row.session_id), [S.a1],
    'a branch account sees only its own waiting chat')
}

async function checkAlertClaim(db) {
  // The webhook's once-per-quiet-period claim (staff-alert-deps.ts notifyCustomerMessage), as the service role.
  await as(db, 'service_role', null)
  const claim = async (id) => (await rows(db, 'select public.messenger_claim_message_alert($1, 600) as ok', [id]))[0].ok
  eq(await claim(S.a2), true, 'the first message of a chat claims the push')
  eq(await claim(S.a2), false, '…the next one inside 10 minutes does not')
  await db.query('update messenger_sessions set staff_read_at = now() where id = $1', [S.a2])
  eq(await claim(S.a2), true, 'after someone read the chat, the next message pushes again')
  eq(await claim(S.a2), false, '…once')
  await db.query("update messenger_sessions set message_alert_at = now() - interval '11 minutes', staff_read_at = null where id = $1", [S.a2])
  eq(await claim(S.a2), true, 'still unread after 10 minutes: one more push')
  eq(await claim('eeeeeeee-0000-4000-8000-0000000000ff'), false, 'no such chat: nothing claimed')

  await as(db, 'authenticated', U.owner)
  await refused(db.query('select public.messenger_claim_message_alert($1, 0)', [S.a1]), '42501', 'staff cannot take (or burn) the push claim')
  await asAnon(db)
  await refused(db.query('select public.messenger_claim_message_alert($1, 0)', [S.a1]), '42501', '…nor anon')
}

async function main() {
  const db = new PGlite()
  try {
    await installPlatformAuth(db)
    await db.exec(STUB_SCHEMA)
    await db.exec(SEED)
    await db.exec(ORDERS)
    await db.exec(readMigration('20261110000421_messenger_automations.sql'))
    await db.exec(chatLogMigration())
    await db.exec(readMigration('20261115073959_messenger_messages_sent_by.sql'))
    for (let pass = 0; pass < 2; pass += 1) await db.exec(readMigration('20261115120822_messenger_chat_unread.sql'))
    await reset(db)
    await seed(db)
    await checkBadge(db)
    await checkMarkRead(db)
    await checkChatList(db)
    await checkAlertClaim(db)
    console.log(`Messenger unread chats SQL: ${checks} checks passed (migration applied twice: idempotent)`)
  } finally {
    await db.close()
  }
}

if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 1 })
