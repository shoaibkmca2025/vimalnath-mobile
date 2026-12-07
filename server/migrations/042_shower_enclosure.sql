-- The Shower Cubicle is now the Shower Enclosure, as the shop asked (8 Dec 2026), and its layout pictures are drawn
-- again (by scripts/draw_shower_tiles.py) in the shop's first approved style: FIX and DOOR written on each panel, the
-- doors hinged with a handle and towel bar, and the plan below. The pictures have new names so phones don't keep the
-- old ones from their cache. Only a name, subtitle or picture still as the app set it changes: anything staff changed
-- in the admin stays.
update cutlist_systems set name = 'Shower Enclosure' where id = 'shower' and name = '16 × 35 Shower Cubicle';
update cutlist_systems set subtitle = 'Hinged glass doors' where id = 'shower' and subtitle = 'Glass shower enclosure';

update cutlist_configurations as layout set image = renamed.image
from (values
  ('/media/images/shower/tiles/door.jpg', '/media/images/shower/enclosure/door.jpg'),
  ('/media/images/shower/tiles/double-door.jpg', '/media/images/shower/enclosure/double-door.jpg'),
  ('/media/images/shower/tiles/fix-door.jpg', '/media/images/shower/enclosure/fix-door.jpg'),
  ('/media/images/shower/tiles/fix-door-fix.jpg', '/media/images/shower/enclosure/fix-door-fix.jpg'),
  ('/media/images/shower/tiles/l-type.jpg', '/media/images/shower/enclosure/l-type.jpg'),
  ('/media/images/shower/tiles/t-type.jpg', '/media/images/shower/enclosure/t-type.jpg')
) as renamed (old, image)
where layout.system_id = 'shower' and layout.image = renamed.old;
