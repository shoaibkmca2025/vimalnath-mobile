-- The Shower Enclosure is now the "16 × 35 Shower Enclosure", as the shop asked (31 Dec 2026): its 16 × 35 profile in
-- the name, written as the other systems' are (12 × 45 Sliding Folding System). Only the name the app set changes: a
-- name staff gave it in the admin stays.
update cutlist_systems set name = '16 × 35 Shower Enclosure' where id = 'shower' and name = 'Shower Enclosure';
