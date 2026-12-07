-- The Shower Cubicle's doors open on hinges, so its layout pictures were drawn again (8 Dec 2026, by
-- scripts/render_shower_tiles.py): each door is shown hinged and a little open, with a towel bar and handle. The new
-- pictures have new names so phones don't keep showing the old ones from their cache. Only pictures still at the
-- earlier 3D renders change: a picture staff uploaded in the admin is left as it is.
update cutlist_configurations as layout set image = replace(layout.image, '/media/images/shower/3d/', '/media/images/shower/hinged/')
where layout.system_id = 'shower' and layout.image in (
  '/media/images/shower/3d/door.jpg',
  '/media/images/shower/3d/double-door.jpg',
  '/media/images/shower/3d/fix-door.jpg',
  '/media/images/shower/3d/fix-door-fix.jpg',
  '/media/images/shower/3d/l-fix-door.jpg',
  '/media/images/shower/3d/l-fix-door-door-fix.jpg'
);
