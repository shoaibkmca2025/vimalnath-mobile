-- The Shower Enclosure's layout pictures are now 3D renders, as the shop asked (8 Dec 2026, by
-- scripts/render_shower_enclosure.py): the slim gold-framed enclosures in a white marble bathroom, all from the same
-- front three-quarter view, each door with a gold towel-bar handle. New file names, so phones don't keep the old
-- pictures from their cache. Only pictures still as the app set them change: a picture staff uploaded stays.
update cutlist_configurations as layout set image = renamed.image
from (values
  ('/media/images/shower/enclosure/door.jpg', '/media/images/shower/shower_door_01.webp'),
  ('/media/images/shower/enclosure/double-door.jpg', '/media/images/shower/shower_double_door_02.webp'),
  ('/media/images/shower/enclosure/fix-door.jpg', '/media/images/shower/shower_fix_door_03.webp'),
  ('/media/images/shower/enclosure/fix-door-fix.jpg', '/media/images/shower/shower_fix_door_fix_04.webp'),
  ('/media/images/shower/enclosure/l-type.jpg', '/media/images/shower/shower_l_type_05.webp'),
  ('/media/images/shower/enclosure/t-type.jpg', '/media/images/shower/shower_t_type_06.webp')
) as renamed (old, image)
where layout.system_id = 'shower' and layout.image = renamed.old;
