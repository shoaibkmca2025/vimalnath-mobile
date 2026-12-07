-- The Shower Cubicle's layout pictures, rendered in 3D in the style of the shop's sample photo (8 Dec 2026, by
-- scripts/render_shower_tiles.py), replace the flat drawings. Only pictures still at the old drawings change: a picture
-- staff uploaded in the admin is left as it is.
update cutlist_configurations as layout set image = renamed.image
from (values
  ('/media/images/shower/door.jpg', '/media/images/shower/3d/door.jpg'),
  ('/media/images/shower/double-door.jpg', '/media/images/shower/3d/double-door.jpg'),
  ('/media/images/shower/config-01.jpg', '/media/images/shower/3d/fix-door.jpg'),
  ('/media/images/shower/config-02.jpg', '/media/images/shower/3d/fix-door-fix.jpg'),
  ('/media/images/shower/config-03.jpg', '/media/images/shower/3d/l-fix-door.jpg'),
  ('/media/images/shower/config-04.jpg', '/media/images/shower/3d/l-fix-door-door-fix.jpg')
) as renamed (old, image)
where layout.system_id = 'shower' and layout.image = renamed.old;
