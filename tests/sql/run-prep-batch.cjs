const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { PGlite } = require('@electric-sql/pglite')
const { installPlatformAuth, as, asAnon, reset, readMigration } = require('./lib/platform-auth.cjs')
const { installInventorySchema } = require('./lib/inventory-live-schema.cjs')

async function main() {
  const db = new PGlite()
  try {
    await installPlatformAuth(db)
    await installInventorySchema(db)
    for (const name of [
      '20261103120000_inventory_counted_and_sell_anyway.sql',
      '20261103130000_inventory_permission_hardening.sql',
      '20261103130100_inventory_transfer_count_lifecycle.sql',
      '20261103130200_inventory_tenant_consistency.sql',
      '20261103130300_inventory_unit_and_delete_guards.sql',
      '20261105120000_inventory_followups.sql',
    ]) await db.exec(readMigration(name))
    const [tenant, other, branch, second, cook, clerk, grams, kg, brew, coffee, water, recipe, key] =
      Array.from({length: 13}, () => randomUUID())
    await db.exec(`
      alter table public.tenants add column inventory_enabled boolean default true;
      alter table public.outlets add column is_active boolean default true;
      create unique index idx_stock_movements_client_request on stock_movements(tenant_id,client_request_id)
        where client_request_id is not null;
      insert into tenants(id) values ('${tenant}'), ('${other}');
      insert into outlets(id,tenant_id,name) values ('${branch}','${tenant}','Kitchen'), ('${second}','${tenant}','Cafe');
      insert into auth.users values ('${cook}'), ('${clerk}');
      insert into app_users(user_id,role,tenant_id,is_owner,permissions,outlet_id) values
        ('${cook}','admin','${tenant}',false,'{inventory}','${branch}'),
        ('${clerk}','admin','${tenant}',false,'{menu}',null);
      insert into inventory_units(id,tenant_id,name,abbreviation,dimension,to_base_factor) values
        ('${grams}','${tenant}','Gram','g','weight',1), ('${kg}','${tenant}','Kilogram','kg','weight',1000);
      insert into inventory_items(id,tenant_id,name,stock_unit_id,is_prep) values
        ('${coffee}','${tenant}','Ground Coffee','${kg}',false), ('${water}','${tenant}','Water','${grams}',false),
        ('${brew}','${tenant}','Brewed Coffee','${grams}',true);
      insert into recipes(id,tenant_id,target_type,prep_item_id,yield_quantity,yield_unit_id)
        values ('${recipe}','${tenant}','prep_item','${brew}',0.8,'${kg}');
      insert into recipe_components(tenant_id,recipe_id,inventory_item_id,quantity,unit_id) values
        ('${tenant}','${recipe}','${coffee}',100,'${grams}'), ('${tenant}','${recipe}','${coffee}',20,'${grams}'),
        ('${tenant}','${recipe}','${water}',900,'${grams}');
      insert into stock_movements(tenant_id,outlet_id,inventory_item_id,reason,quantity_delta) values
        ('${tenant}','${branch}','${coffee}','receive',1), ('${tenant}','${branch}','${water}','receive',1500),
        ('${tenant}','${second}','${water}','receive',10000);
    `)
    await db.exec(readMigration('20261230120000_inventory_prep_batch.sql'))
    const batch = async (qty, request = null, preview = null, outlet = branch, store = tenant) =>
      (await db.query('select public.inventory_prep_batch($1,$2,$3,$4,$5,$6) as result',
        [store,brew,outlet,qty,request,preview && JSON.stringify(preview)])).rows[0].result
    const balances = async () => Object.fromEntries((await db.query(
      'select inventory_item_id, current_qty from inventory_stock where outlet_id=$1',[branch]
    )).rows.map(r=>[r.inventory_item_id, Number(r.current_qty)]))
    await db.exec(readMigration('20261230120100_prep_batch_tracking.sql'))
    // Orders placed before tracking began should never eat the first batch.
    await db.query("insert into stock_movements(tenant_id,outlet_id,inventory_item_id,reason,quantity_delta) values ($1,$2,$3,'sale',-75)", [tenant,branch,brew])
    await asAnon(db)
    await assert.rejects(batch(800), /permission denied/)
    await as(db,'authenticated',clerk)
    await assert.rejects(batch(800), /permission/i)
    await as(db,'authenticated',cook)
    for (const outlet of [second,null]) await assert.rejects(batch(800,null,null,outlet), /permission/i)
    await assert.rejects(batch(800,null,null,branch,other), /permission/i)
    for (const qty of [0,-1,0.00001]) await assert.rejects(batch(qty), /quantity/i)
    const plan = await batch(800)
    assert.equal(plan.inputs.length,2)
    assert.deepEqual(await balances(),{[coffee]:1,[water]:1500,[brew]:-75})
    await assert.rejects(batch(800,key,{}), /changed/i)
    await batch(800,key,plan)
    await batch(800,key,plan)
    assert.deepEqual(await balances(),{[coffee]:0.88,[water]:600,[brew]:800})
    assert.equal((await db.query('select counted_at is not null as tracked from inventory_stock where outlet_id=$1 and inventory_item_id=$2',[branch,brew])).rows[0].tracked, true, 'first batch starts tracking the prep shelf')
    await assert.rejects(batch(800,randomUUID(),plan), /Water/)
    assert.deepEqual(await balances(),{[coffee]:0.88,[water]:600,[brew]:800})
    await batch(400,randomUUID(),await batch(400))
    assert.deepEqual(await balances(),{[coffee]:0.82,[water]:150,[brew]:1200})
    await assert.rejects(db.query(`insert into stock_movements(tenant_id,outlet_id,inventory_item_id,reason,quantity_delta)
      values ($1,$2,$3,'prep_in',1)`,[tenant,branch,brew]),{code:'42501'})
    await reset(db)
    await db.exec(`insert into stock_movements(tenant_id,outlet_id,inventory_item_id,reason,quantity_delta) values
        ('${tenant}','${branch}','${brew}','sale',-100), ('${tenant}','${branch}','${brew}','stocktake',50);
      update recipes set yield_quantity=null where id='${recipe}';`)
    assert.deepEqual(await balances(),{[coffee]:0.82,[water]:150,[brew]:1150})
    await as(db,'authenticated',cook)
    await assert.rejects(batch(800), /yield/i)
    console.log('Prep batches: permissions, preview, units, retries, shortages, half batch, sale, count and yield passed')
  } finally { await db.close() }
}
main().catch(e=>{ console.error(e.message, e.stack); process.exitCode=1 })
