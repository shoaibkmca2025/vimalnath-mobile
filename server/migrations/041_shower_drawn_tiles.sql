-- The Shower Cubicle's layout pictures are drawn again (8 Dec 2026, by scripts/draw_shower_tiles.py) in the same flat
-- style as the sliding and folding tiles: the front to scale, with an F on each fix and hinged doors, and the plan
-- below. The shop explained the last layout: its back fix runs from between the two doors back to the wall, an
-- upside-down T, so it is called the T Type. The pictures have new names so phones don't keep the old ones from their
-- cache. Only pictures and names still as the app set them change: anything staff changed in the admin stays.
update cutlist_configurations as layout set image = renamed.image
from (values
  ('/media/images/shower/hinged/door.jpg', '/media/images/shower/tiles/door.jpg'),
  ('/media/images/shower/hinged/double-door.jpg', '/media/images/shower/tiles/double-door.jpg'),
  ('/media/images/shower/hinged/fix-door.jpg', '/media/images/shower/tiles/fix-door.jpg'),
  ('/media/images/shower/hinged/fix-door-fix.jpg', '/media/images/shower/tiles/fix-door-fix.jpg'),
  ('/media/images/shower/hinged/l-fix-door.jpg', '/media/images/shower/tiles/l-type.jpg'),
  ('/media/images/shower/hinged/l-fix-door-door-fix.jpg', '/media/images/shower/tiles/t-type.jpg')
) as renamed (old, image)
where layout.system_id = 'shower' and layout.image = renamed.old;

update cutlist_configurations set name = 'T Type: Fix + Door + Door + Fix + Back Fix'
where system_id = 'shower' and name = 'Fix + Door + Door + Fix + Back Fix'
  and not exists (select 1 from cutlist_configurations where system_id = 'shower' and name = 'T Type: Fix + Door + Door + Fix + Back Fix');
