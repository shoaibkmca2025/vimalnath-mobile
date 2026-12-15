-- The 16 × 35 Shower Cubicle joins the app's Cutlist tab (8 Dec 2026). Its layouts and cutting sizes come later; until then
-- the app shows its card and a page saying they are on the way. Staff can rename it and add its photo in the admin.
-- A new, empty database gets it here too: the seed import that follows keeps it and adds the other three.
insert into cutlist_systems (id, name, subtitle, photo, sort_order)
select 'shower', '16 × 35 Shower Cubicle', 'Glass shower enclosure', null, coalesce(max(sort_order) + 1, 3) from cutlist_systems
on conflict (id) do nothing;
