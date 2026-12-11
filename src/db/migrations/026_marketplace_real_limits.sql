-- Listing rules brought back inside what the marketplaces actually allow (owner chose "Use the real limits, make 8
-- images" on 2026-12-09). The saved rules asked for 15-99 images on Gumroad and Etsy, but Gumroad takes at most 8
-- covers and Etsy at most 20 photos, so every listing the Factory drafted came out "invalid". The saved Etsy title,
-- tag and file limits were also above Etsy's own (140 characters, 13 tags, 5 files).
--
-- Only the saved settings row changes, and only the numbers named here: every other saved rule stays as it was.
-- A database that never saved marketplace settings has no row, so nothing happens there.
UPDATE settings
SET value = json_set(value,
    '$.gumroad.rules.imagesMin', 1,
    '$.gumroad.rules.imagesMax', 8,
    '$.gumroad.rules.unverifiedRules', json((SELECT json_group_array(j.value) FROM json_each(settings.value, '$.gumroad.rules.unverifiedRules') j WHERE j.value <> 'imagesMax')))
WHERE key = 'marketplaces' AND json_type(value, '$.gumroad.rules') = 'object';

UPDATE settings
SET value = json_set(value,
    '$.etsy.rules.imagesMin', 1,
    '$.etsy.rules.imagesMax', 20,
    '$.etsy.rules.titleMax', min(140, coalesce(json_extract(value, '$.etsy.rules.titleMax'), 140)),
    '$.etsy.rules.titleMin', min(coalesce(json_extract(value, '$.etsy.rules.titleMin'), 10), 140),
    '$.etsy.rules.tagsMax', min(13, coalesce(json_extract(value, '$.etsy.rules.tagsMax'), 13)),
    '$.etsy.rules.tagsMin', min(coalesce(json_extract(value, '$.etsy.rules.tagsMin'), 1), 13),
    '$.etsy.rules.filesMax', min(5, coalesce(json_extract(value, '$.etsy.rules.filesMax'), 5)),
    '$.etsy.rules.unverifiedRules', json((SELECT json_group_array(j.value) FROM json_each(settings.value, '$.etsy.rules.unverifiedRules') j WHERE j.value NOT IN ('imagesMax', 'filesMax'))))
WHERE key = 'marketplaces' AND json_type(value, '$.etsy.rules') = 'object';
