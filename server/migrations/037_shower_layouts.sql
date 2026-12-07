-- The 16 × 35 Shower Cubicle's four layouts, as the shop asked (8 Dec 2026). Their pictures ship with the app (drawn by
-- scripts/draw_shower_tiles.py); staff can rename a layout or change its picture in the admin. Cutting sizes come later.
-- Added only where the shower cubicle has no layouts yet, so a list someone already edited is left alone.
insert into cutlist_configurations (system_id, name, image, sort_order)
select 'shower', layout.name, layout.image, layout.sort_order
from (values
  ('Fix + Door', '/media/images/shower/config-01.jpg', 0),
  ('Fix + Door + Fix', '/media/images/shower/config-02.jpg', 1),
  ('L Type: Fix + Door + Back Fix', '/media/images/shower/config-03.jpg', 2),
  ('Fix + Door + Door + Fix + Back Fix', '/media/images/shower/config-04.jpg', 3)
) as layout (name, image, sort_order)
where exists (select 1 from cutlist_systems where id = 'shower')
  and not exists (select 1 from cutlist_configurations where system_id = 'shower');
