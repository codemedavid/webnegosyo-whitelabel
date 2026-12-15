// New-client price (20261216090000_new_client_price_999.sql), in an isolated
// PostgreSQL (PGlite): a new subscription row starts at ₱999, and every row
// that existed before the migration keeps the price it had.
const { PGlite } = require('@electric-sql/pglite')
const assert = require('node:assert/strict')
const { readMigration } = require('./lib/platform-auth.cjs')

const MIGRATION = '20261216090000_new_client_price_999.sql'
const OLD = 'aaaaaaaa-0000-4000-8000-000000000001'
const CUSTOM = 'aaaaaaaa-0000-4000-8000-000000000002'
const NEW = 'aaaaaaaa-0000-4000-8000-000000000003'

async function main() {
  const db = new PGlite()
  try {
    await db.exec(`
      create table tenants (id uuid primary key);
      create table tenant_subscriptions (
        tenant_id uuid primary key references tenants(id),
        status text not null default 'active',
        monthly_price_php numeric(10, 2) not null default 649
      );
      insert into tenants values ('${OLD}'), ('${CUSTOM}'), ('${NEW}');
      insert into tenant_subscriptions (tenant_id) values ('${OLD}');
      insert into tenant_subscriptions (tenant_id, monthly_price_php) values ('${CUSTOM}', 500);
    `)
    await db.exec(readMigration(MIGRATION))
    await db.exec(readMigration(MIGRATION))

    const price = async (id) =>
      Number((await db.query('select monthly_price_php from tenant_subscriptions where tenant_id = $1', [id])).rows[0].monthly_price_php)

    assert.equal(await price(OLD), 649, 'an existing ₱649 client keeps ₱649')
    assert.equal(await price(CUSTOM), 500, 'an existing custom price is untouched')
    await db.query('insert into tenant_subscriptions (tenant_id) values ($1)', [NEW])
    assert.equal(await price(NEW), 999, 'a new client starts at ₱999')
    console.log('New-client price: 3 checks passed.')
  } finally {
    await db.close()
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
