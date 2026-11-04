-- Loly's Cafe (tenant d0b006a9-c1ce-444a-8f6d-77c44fb739db): recipes copied from
-- the owner's old-POS inventory screenshots in this folder.
--
-- DO NOT RUN until the opening stock count is recorded. Store-wide checkout reads
-- inventory_items.current_qty: a dish whose recipe uses an ingredient at 0 is
-- refused as "sold out", and auto_86_enabled is ON for this store.
--
-- target: 'base' = every order of the dish; 'Iced' / 'Hot' = added only when that
-- Temperature option is picked (option recipes ADD to the base).
-- Idempotent: re-running replaces these dishes' recipes.

begin;

create temp table loly_lines (item text, target text, ingredient text, qty numeric, unit text, ord int) on commit drop;

insert into loly_lines values
  -- Coffee
  ('AMERICANO','base','Coffee beans',18,'g',1),
  ('AMERICANO','Hot','Hot cup',1,'pc',1),
  ('AMERICANO','Iced','Cold cup',1,'pc',1), ('AMERICANO','Iced','Straw',1,'pc',2),

  ('CAFE MOCHA','base','Coffee beans',18,'g',1), ('CAFE MOCHA','base','Chocolate sauce',20,'ml',2), ('CAFE MOCHA','base','Milk',180,'ml',3),
  ('CAFE MOCHA','Hot','Hot cup',1,'pc',1),
  ('CAFE MOCHA','Iced','Cold cup',1,'pc',1), ('CAFE MOCHA','Iced','Straw',1,'pc',2),

  ('CARAMEL','base','Coffee beans',18,'g',1), ('CARAMEL','base','Caramel sauce',10,'ml',2), ('CARAMEL','base','Caramel syrup',20,'ml',3), ('CARAMEL','base','Milk',180,'ml',4),
  ('CARAMEL','Hot','Hot cup',1,'pc',1),
  ('CARAMEL','Iced','Cold cup',1,'pc',1), ('CARAMEL','Iced','Straw',1,'pc',2),

  ('FRENCH VANILLA','base','Coffee beans',18,'g',1), ('FRENCH VANILLA','base','French vanilla syrup',20,'ml',2), ('FRENCH VANILLA','base','Milk',180,'ml',3),
  ('FRENCH VANILLA','Hot','Hot cup',1,'pc',1),
  ('FRENCH VANILLA','Iced','Cold cup',1,'pc',1), ('FRENCH VANILLA','Iced','Straw',1,'pc',2),

  -- Old POS had 180 g beans on Hazelnut - Hot (typo; every other coffee is 18 g).
  ('HAZELNUT','base','Coffee beans',18,'g',1), ('HAZELNUT','base','Hazelnut syrup',20,'ml',2), ('HAZELNUT','base','Milk',180,'ml',3),
  ('HAZELNUT','Hot','Hot cup',1,'pc',1),
  ('HAZELNUT','Iced','Cold cup',1,'pc',1), ('HAZELNUT','Iced','Straw',1,'pc',2),

  -- Matcha
  ('MATCHA LATTE','base','Matcha sauce',10,'g',1),
  ('MATCHA LATTE','Hot','Hot cup',1,'pc',1), ('MATCHA LATTE','Hot','Matcha powder',10,'g',2),
  ('MATCHA LATTE','Iced','Cold cup',1,'pc',1), ('MATCHA LATTE','Iced','Matcha powder',3,'g',2), ('MATCHA LATTE','Iced','Straw',1,'pc',3),

  ('MATCHA STRAWBERRY','base','Matcha powder',3,'g',1), ('MATCHA STRAWBERRY','base','Strawberry jam',15,'ml',2), ('MATCHA STRAWBERRY','base','Strawberry syrup (Monin)',10,'ml',3),
  ('MATCHA STRAWBERRY','Hot','Hot cup',1,'pc',1), ('MATCHA STRAWBERRY','Hot','Milk',180,'ml',2),
  ('MATCHA STRAWBERRY','Iced','Cold cup',1,'pc',1), ('MATCHA STRAWBERRY','Iced','Straw',1,'pc',2),

  ('SEA SALT MATCHA','base','Matcha powder',3,'g',1), ('SEA SALT MATCHA','base','Milk',180,'ml',2),
  ('SEA SALT MATCHA','Hot','Hot cup',1,'pc',1),
  ('SEA SALT MATCHA','Iced','Cold cup',1,'pc',1), ('SEA SALT MATCHA','Iced','Straw',1,'pc',2),

  ('WHITE CHOCOLATE MATCHA','base','Matcha powder',3,'g',1), ('WHITE CHOCOLATE MATCHA','base','White chocolate sauce',20,'ml',2), ('WHITE CHOCOLATE MATCHA','base','White chocolate syrup',15,'ml',3),
  ('WHITE CHOCOLATE MATCHA','Hot','Hot cup',1,'pc',1),
  ('WHITE CHOCOLATE MATCHA','Iced','Cold cup',1,'pc',1), ('WHITE CHOCOLATE MATCHA','Iced','Straw',1,'pc',2),

  -- Frappe
  ('BISCOFF FRAPPE','base','Cold cup',1,'pc',1), ('BISCOFF FRAPPE','base','Milk',180,'ml',2), ('BISCOFF FRAPPE','base','Straw',1,'pc',3),
  ('CHOCOLATE FRAPPE','base','Cold cup',1,'pc',1), ('CHOCOLATE FRAPPE','base','Straw',1,'pc',2),
  ('COOKIES AND CREAM','base','Cold cup',1,'pc',1), ('COOKIES AND CREAM','base','Straw',1,'pc',2),
  ('MOCHA FRAPPE','base','Cold cup',1,'pc',1), ('MOCHA FRAPPE','base','Straw',1,'pc',2),
  ('MATCHA FRAPPE','base','Cold cup',1,'pc',1), ('MATCHA FRAPPE','base','Straw',1,'pc',2),
  ('STRAWBERRY FRAPPE','base','Cold cup',1,'pc',1), ('STRAWBERRY FRAPPE','base','Straw',1,'pc',2),

  -- Coolers
  ('HONEY PEACH BREEZE','base','Cold cup',1,'pc',1), ('HONEY PEACH BREEZE','base','Honey peach syrup (Monin)',30,'ml',2), ('HONEY PEACH BREEZE','base','Sprite',1,'pc',3), ('HONEY PEACH BREEZE','base','Straw',1,'pc',4),
  ('PASSION FRUIT BREEZE','base','Cold cup',1,'pc',1), ('PASSION FRUIT BREEZE','base','Passion fruit syrup (Monin)',30,'ml',2), ('PASSION FRUIT BREEZE','base','Sprite',1,'pc',3), ('PASSION FRUIT BREEZE','base','Straw',1,'pc',4),
  ('STRAWBERRY BREEZE','base','Cold cup',1,'pc',1), ('STRAWBERRY BREEZE','base','Sprite',1,'pc',2), ('STRAWBERRY BREEZE','base','Straw',1,'pc',3), ('STRAWBERRY BREEZE','base','Strawberry syrup (Monin)',30,'ml',4),

  -- Non-coffee (old POS "Scramble" = Classic Scramble)
  ('CLASSIC SCRAMBLE','base','Milk',100,'ml',1),

  -- Rice meals
  ('BACON','base','Bacon (serving)',1,'pc',1), ('BACON','base','Egg',1,'pc',2), ('BACON','base','Garlic rice (serving)',1,'pc',3),
  ('CHICKEN','base','Chicken (serving)',1,'pc',1), ('CHICKEN','base','Egg',1,'pc',2), ('CHICKEN','base','Garlic rice (serving)',1,'pc',3),
  ('CHICKEN KARAGE','base','Chicken karaage (serving)',1,'pc',1), ('CHICKEN KARAGE','base','Egg',1,'pc',2), ('CHICKEN KARAGE','base','Garlic rice (serving)',1,'pc',3),
  ('SHANGHAI','base','Egg',1,'pc',1), ('SHANGHAI','base','Garlic rice (serving)',1,'pc',2), ('SHANGHAI','base','Shanghai (serving)',1,'pc',3),
  ('SPAM','base','Egg',1,'pc',1), ('SPAM','base','Garlic rice (serving)',1,'pc',2), ('SPAM','base','Spam (serving)',1,'pc',3),
  ('TOCINO','base','Egg',1,'pc',1), ('TOCINO','base','Garlic rice (serving)',1,'pc',2), ('TOCINO','base','Tocino (serving)',1,'pc',3),

  -- Pica pica
  ('FRIES','base','Fries (serving)',1,'pc',1),
  ('CHICKEN POPS','base','Chicken poppers (serving)',1,'pc',1),
  ('CHICKEN POPS SPICY','base','Chicken poppers spicy (serving)',1,'pc',1),
  ('CHICKEN SKIN','base','Chicken skin (serving)',1,'pc',1),
  ('NUGGETS','base','Nuggets (serving)',1,'pc',1),
  ('MOZZARELLA','base','Mozzarella sticks (serving)',1,'pc',1);

create temp table loly_resolved on commit drop as
select l.*, m.id as menu_item_id,
       case when l.target = 'base' then null else (
         select o->>'id'
           from jsonb_array_elements(m.variation_types) vt, jsonb_array_elements(vt->'options') o
          where vt->>'name' = 'Temperature' and o->>'name' = l.target
       ) end as option_id,
       i.id as ingredient_id, u.id as unit_id
  from loly_lines l
  left join menu_items m on m.tenant_id = 'd0b006a9-c1ce-444a-8f6d-77c44fb739db' and m.name = l.item
  left join inventory_items i on i.tenant_id = 'd0b006a9-c1ce-444a-8f6d-77c44fb739db' and i.name = l.ingredient
  left join inventory_units u on u.tenant_id = 'd0b006a9-c1ce-444a-8f6d-77c44fb739db' and u.abbreviation = l.unit;

-- Fail loudly on any line that did not resolve (renamed dish, option, ingredient).
do $$
declare bad int;
begin
  select count(*) into bad from loly_resolved
   where menu_item_id is null or ingredient_id is null or unit_id is null
      or (target <> 'base' and option_id is null);
  if bad > 0 then raise exception 'Loly recipes: % unresolved line(s)', bad; end if;
end $$;

delete from recipes r
 where r.tenant_id = 'd0b006a9-c1ce-444a-8f6d-77c44fb739db'
   and r.menu_item_id in (select distinct menu_item_id from loly_resolved)
   and r.target_type in ('menu_item', 'variation_option');

insert into recipes (tenant_id, target_type, menu_item_id, variation_option_id, notes)
select distinct 'd0b006a9-c1ce-444a-8f6d-77c44fb739db'::uuid,
       case when target = 'base' then 'menu_item' else 'variation_option' end,
       menu_item_id, option_id, 'From old-POS inventory screenshots (2026-10-21)'
  from loly_resolved;

insert into recipe_components (tenant_id, recipe_id, inventory_item_id, quantity, unit_id, sort_order)
select 'd0b006a9-c1ce-444a-8f6d-77c44fb739db', r.id, l.ingredient_id, l.qty, l.unit_id, l.ord
  from loly_resolved l
  join recipes r on r.tenant_id = 'd0b006a9-c1ce-444a-8f6d-77c44fb739db'
               and r.menu_item_id = l.menu_item_id
               and r.variation_option_id is not distinct from l.option_id
               and r.target_type = case when l.target = 'base' then 'menu_item' else 'variation_option' end;

select (select count(*) from recipes where tenant_id = 'd0b006a9-c1ce-444a-8f6d-77c44fb739db') as recipes,
       (select count(*) from recipe_components where tenant_id = 'd0b006a9-c1ce-444a-8f6d-77c44fb739db') as components,
       (select count(*) from loly_lines) as expected_components;

commit;
