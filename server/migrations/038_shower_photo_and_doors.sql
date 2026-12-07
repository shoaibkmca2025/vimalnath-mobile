-- The shop's photo for the 16 × 35 Shower Cubicle card, and two more layouts at the top of its list: Door and Double
-- Door (8 Dec 2026). The photo and pictures ship with the app (drawn by scripts/draw_shower_tiles.py).
-- A photo staff already chose is kept; the two layouts are added once, ahead of whatever the list holds.
update cutlist_systems set photo = '/media/images/shower-cubicle-photo.webp' where id = 'shower' and photo is null;

update cutlist_configurations set sort_order = sort_order + 2
where system_id = 'shower'
  and not exists (select 1 from cutlist_configurations where system_id = 'shower' and name in ('Door', 'Double Door'));

insert into cutlist_configurations (system_id, name, image, sort_order)
select 'shower', layout.name, layout.image, layout.sort_order
from (values
  ('Door', '/media/images/shower/door.jpg', 0),
  ('Double Door', '/media/images/shower/double-door.jpg', 1)
) as layout (name, image, sort_order)
where exists (select 1 from cutlist_systems where id = 'shower')
  and not exists (select 1 from cutlist_configurations where system_id = 'shower' and name in ('Door', 'Double Door'));
