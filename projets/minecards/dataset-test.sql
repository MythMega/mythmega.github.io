-- ============================================================================
-- dataset-test.sql - Disposable dataset for the MineCards TEST database
--
-- Apply with:
--   npx wrangler d1 execute minecard-db-test --file=./dataset-test.sql --remote
--
-- Every pseudo contains TESTUSERBDD, the marker understood by the backend
-- cleanup script. Remove the whole dataset with:
--   npx wrangler d1 execute minecard-db-test \
--     --file=./sql/schema/admin/clean_testuserbdd_accounts.sql --remote
--
-- Contents:
--   - 60 accounts created during 2026, spread over the year;
--   - 4 accounts created in 2025 and 2 in 2027, to prove the year filters;
--   - trainer cards, favourites and wishlists for the 2026 accounts;
--   - 180 likes in 2026, plus a few rows outside the year;
--   - 35 completed trades in 2026, plus pending, proposed, declined, cancelled
--     and expired rows, and completed rows in 2025/2027;
--   - 120 booster openings and 60 friend picks in 2026, plus old/future rows;
--   - 12 online save rows.
--
-- The ids are deterministic, so the script can be replayed. It never touches
-- an account that does not use the TESTUSERBDD marker.
-- ============================================================================

-- Accounts ------------------------------------------------------------------
-- The main block is generated from a recursive counter; the six accounts
-- outside 2026 are written explicitly. `all_users` is reused by the cards.
WITH RECURSIVE n(i) AS (
  SELECT 1
  UNION ALL
  SELECT i + 1 FROM n WHERE i < 60
),
extra(i, uuid, created_at) AS (
  VALUES
    (101, '00000000-0000-4000-8000-000000000101', '2025-03-01 12:00:00'),
    (102, '00000000-0000-4000-8000-000000000102', '2025-06-01 12:00:00'),
    (103, '00000000-0000-4000-8000-000000000103', '2025-09-01 12:00:00'),
    (104, '00000000-0000-4000-8000-000000000104', '2025-12-01 12:00:00'),
    (105, '00000000-0000-4000-8000-000000000105', '2027-01-15 12:00:00'),
    (106, '00000000-0000-4000-8000-000000000106', '2027-02-15 12:00:00')
),
all_users(i, uuid, created_at) AS (
  SELECT
    i,
    printf('00000000-0000-4000-8000-%012d', i),
    printf('2026-%02d-%02d 12:00:00', 1 + ((i - 1) % 11), 1 + ((i - 1) % 27))
  FROM n
  UNION ALL
  SELECT i, uuid, created_at FROM extra
)
INSERT OR REPLACE INTO users (uuid, auth_code, created_at, updated_at)
SELECT uuid, printf('TEST%012d', i), created_at, created_at
FROM all_users;

-- Trainer cards -------------------------------------------------------------
WITH RECURSIVE n(i) AS (
  SELECT 1
  UNION ALL
  SELECT i + 1 FROM n WHERE i < 60
),
extra(i, uuid, created_at) AS (
  VALUES
    (101, '00000000-0000-4000-8000-000000000101', '2025-03-01 12:00:00'),
    (102, '00000000-0000-4000-8000-000000000102', '2025-06-01 12:00:00'),
    (103, '00000000-0000-4000-8000-000000000103', '2025-09-01 12:00:00'),
    (104, '00000000-0000-4000-8000-000000000104', '2025-12-01 12:00:00'),
    (105, '00000000-0000-4000-8000-000000000105', '2027-01-15 12:00:00'),
    (106, '00000000-0000-4000-8000-000000000106', '2027-02-15 12:00:00')
),
all_users(i, uuid, created_at) AS (
  SELECT
    i,
    printf('00000000-0000-4000-8000-%012d', i),
    printf('2026-%02d-%02d 12:00:00', 1 + ((i - 1) % 11), 1 + ((i - 1) % 27))
  FROM n
  UNION ALL
  SELECT i, uuid, created_at FROM extra
)
INSERT OR REPLACE INTO cards (
  uuid, username, background_card_id, profile_picture_id, title_id,
  card_color_id, username_color_id, location_id, open_booster,
  different_cards, date_first_card, level, block_mined, picks, points,
  updated_at, card_layout, profile_icon_size, profile_icon_align,
  profile_icon_shape, card_rarity, title_color_id
)
SELECT
  uuid,
  printf('TESTUSERBDD Player %02d', i),
  'default',
  CASE i % 3
    WHEN 0 THEN 'assets/img/profile/default/minecards.png'
    WHEN 1 THEN 'assets/img/profile/default/steve.png'
    ELSE 'assets/img/profile/default/alex.png'
  END,
  'none',
  'auto',
  'auto',
  'assets/img/card_back.png',
  i * 3,
  i * 2,
  substr(created_at, 1, 10),
  1 + ((i - 1) % 30),
  i * 7,
  i % 9,
  i * 13,
  created_at,
  'classic',
  'normal',
  'center',
  'normal',
  1 + ((i - 1) % 6),
  'auto'
FROM all_users;

-- Favourites and wishlist ---------------------------------------------------
WITH RECURSIVE n(i) AS (
  SELECT 1
  UNION ALL
  SELECT i + 1 FROM n WHERE i < 60
)
INSERT OR REPLACE INTO favorite (
  uuid, trophy1, trophy2, card1, card2, card3, card4, updated_at
)
SELECT
  printf('00000000-0000-4000-8000-%012d', i),
  'A1_completion_bronze',
  'A2_completion_bronze',
  'SERIE-A1 / W001_classic',
  'SERIE-A1 / W002_foil',
  'SERIE-A2 / W001_classic',
  'SERIE-A3 / W001_foil',
  printf('2026-%02d-%02d 12:00:00', 1 + ((i - 1) % 11), 1 + ((i - 1) % 27))
FROM n;

WITH RECURSIVE n(i) AS (
  SELECT 1
  UNION ALL
  SELECT i + 1 FROM n WHERE i < 60
)
INSERT OR REPLACE INTO wishlist (
  uuid, card1, card2, card3, card4, card5,
  card6, card7, card8, card9, card10, updated_at
)
SELECT
  printf('00000000-0000-4000-8000-%012d', i),
  'SERIE-A1 / W010_classic',
  'SERIE-A1 / W011_foil',
  'SERIE-A1 / W012_classic',
  'SERIE-A2 / W010_foil',
  'SERIE-A2 / W011_classic',
  'SERIE-A2 / W012_foil',
  'SERIE-A3 / W010_classic',
  'SERIE-A3 / W011_foil',
  'SERIE-A3 / W012_classic',
  'SERIE-A1 / F001_classic',
  printf('2026-%02d-%02d 12:00:00', 1 + ((i - 1) % 11), 1 + ((i - 1) % 27))
FROM n;

-- Likes ---------------------------------------------------------------------
-- Three likes per account, on three different friends. The pair and the day
-- are both part of the primary key, so each row is distinct.
WITH RECURSIVE n(i) AS (
  SELECT 1
  UNION ALL
  SELECT i + 1 FROM n WHERE i < 60
),
d(k) AS (VALUES (0), (1), (2))
INSERT OR REPLACE INTO like_daily_target (liker_uuid, target_uuid, day, created_at)
SELECT
  printf('00000000-0000-4000-8000-%012d', i),
  printf('00000000-0000-4000-8000-%012d', ((i + k) % 60) + 1),
  printf('2026-%02d-%02d', 1 + ((i + k - 1) % 11), 1 + ((i + k - 1) % 27)),
  printf('2026-%02d-%02d 18:00:00', 1 + ((i + k - 1) % 11), 1 + ((i + k - 1) % 27))
FROM n
CROSS JOIN d;

INSERT OR REPLACE INTO like_daily_target (liker_uuid, target_uuid, day, created_at)
VALUES
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000102', '2025-06-01', '2025-06-01 18:00:00'),
  ('00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000101', '2025-06-02', '2025-06-02 18:00:00'),
  ('00000000-0000-4000-8000-000000000105', '00000000-0000-4000-8000-000000000106', '2027-01-20', '2027-01-20 18:00:00'),
  ('00000000-0000-4000-8000-000000000106', '00000000-0000-4000-8000-000000000105', '2027-02-20', '2027-02-20 18:00:00');

-- Counters of the receivers. The fractional part is what the next authenticated
-- read converts into Sparks.
WITH RECURSIVE n(i) AS (
  SELECT 1
  UNION ALL
  SELECT i + 1 FROM n WHERE i < 60
),
extra(uuid) AS (
  VALUES
    ('00000000-0000-4000-8000-000000000101'),
    ('00000000-0000-4000-8000-000000000102'),
    ('00000000-0000-4000-8000-000000000103'),
    ('00000000-0000-4000-8000-000000000104'),
    ('00000000-0000-4000-8000-000000000105'),
    ('00000000-0000-4000-8000-000000000106')
),
test_users(uuid) AS (
  SELECT printf('00000000-0000-4000-8000-%012d', i) FROM n
  UNION ALL
  SELECT uuid FROM extra
)
INSERT OR REPLACE INTO likes (uuid, like_count, bonus_from_like, updated_at)
SELECT target_uuid, COUNT(*), COUNT(*) * 0.1, MAX(created_at)
FROM like_daily_target
WHERE target_uuid IN (SELECT uuid FROM test_users)
GROUP BY target_uuid;

-- Trades --------------------------------------------------------------------
-- 1..30 completed, 31 pending, 32 proposed, 33 declined, 34 cancelled,
-- 35 expired, 36..40 completed. Only one open row per initiator, as the
-- partial unique index requires.
WITH RECURSIVE n(i) AS (
  SELECT 1
  UNION ALL
  SELECT i + 1 FROM n WHERE i < 40
),
t(i, status, rarity, created_at) AS (
  SELECT
    i,
    CASE
      WHEN i <= 30 THEN 'completed'
      WHEN i = 31 THEN 'pending'
      WHEN i = 32 THEN 'proposed'
      WHEN i = 33 THEN 'declined'
      WHEN i = 34 THEN 'cancelled'
      WHEN i = 35 THEN 'expired'
      ELSE 'completed'
    END,
    1 + ((i - 1) % 6),
    CASE
      WHEN i IN (31, 32) THEN '2026-12-05 10:00:00'
      ELSE printf('2026-%02d-%02d 09:00:00', 1 + ((i - 1) % 11), 1 + ((i - 1) % 27))
    END
  FROM n
)
INSERT OR REPLACE INTO trades (
  id, status, rarity, initiator_uuid, responder_uuid,
  initiator_card_key, initiator_card_json,
  responder_card_key, responder_card_json,
  sparks_cost, ender_eyes_cost, created_at, updated_at, expires_at,
  initiator_claimed_at, responder_claimed_at, closed_at
)
SELECT
  printf('10000000-0000-4000-8000-%012d', i),
  status,
  rarity,
  printf('00000000-0000-4000-8000-%012d', i),
  printf('00000000-0000-4000-8000-%012d', (i % 60) + 1),
  printf('SERIE-A1 / W%03d_classic', i),
  printf(
    '{"key":"SERIE-A1 / W%03d_classic","card_id":"W%03d","style":"classic","set":"A1","rarity":%d,"name":"TESTUSERBDD card %d"}',
    i, i, rarity, i
  ),
  CASE
    WHEN status IN ('completed', 'proposed')
      THEN printf('SERIE-A1 / W%03d_classic', i + 1)
  END,
  CASE
    WHEN status IN ('completed', 'proposed')
      THEN printf(
        '{"key":"SERIE-A1 / W%03d_classic","card_id":"W%03d","style":"classic","set":"A1","rarity":%d,"name":"TESTUSERBDD card %d"}',
        i + 1, i + 1, rarity, i + 1
      )
  END,
  rarity * rarity,
  MIN(5, rarity),
  created_at,
  CASE
    WHEN status IN ('completed', 'declined', 'cancelled', 'expired')
      THEN datetime(created_at, '+2 hours')
    ELSE created_at
  END,
  datetime(created_at, '+1 day'),
  CASE WHEN status = 'completed' THEN created_at END,
  CASE WHEN status = 'completed' THEN datetime(created_at, '+2 hours') END,
  CASE
    WHEN status IN ('completed', 'declined', 'cancelled', 'expired')
      THEN datetime(created_at, '+2 hours')
  END
FROM t;

INSERT OR REPLACE INTO trades (
  id, status, rarity, initiator_uuid, responder_uuid,
  initiator_card_key, initiator_card_json,
  responder_card_key, responder_card_json,
  sparks_cost, ender_eyes_cost, created_at, updated_at, expires_at,
  initiator_claimed_at, responder_claimed_at, closed_at
)
VALUES
  (
    '20000000-0000-4000-8000-000000000101', 'completed', 2,
    '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000102',
    'SERIE-A1 / W003_classic',
    '{"key":"SERIE-A1 / W003_classic","card_id":"W003","style":"classic","set":"A1","rarity":2,"name":"Old card"}',
    'SERIE-A1 / W004_classic',
    '{"key":"SERIE-A1 / W004_classic","card_id":"W004","style":"classic","set":"A1","rarity":2,"name":"Old card"}',
    4, 2, '2025-06-01 09:00:00', '2025-06-01 11:00:00', '2025-06-02 09:00:00',
    '2025-06-01 09:00:00', '2025-06-01 11:00:00', '2025-06-01 11:00:00'
  ),
  (
    '20000000-0000-4000-8000-000000000102', 'completed', 3,
    '00000000-0000-4000-8000-000000000103', '00000000-0000-4000-8000-000000000104',
    'SERIE-A1 / W005_classic',
    '{"key":"SERIE-A1 / W005_classic","card_id":"W005","style":"classic","set":"A1","rarity":3,"name":"Old card"}',
    'SERIE-A1 / W006_classic',
    '{"key":"SERIE-A1 / W006_classic","card_id":"W006","style":"classic","set":"A1","rarity":3,"name":"Old card"}',
    9, 3, '2025-09-01 09:00:00', '2025-09-01 11:00:00', '2025-09-02 09:00:00',
    '2025-09-01 09:00:00', '2025-09-01 11:00:00', '2025-09-01 11:00:00'
  ),
  (
    '20000000-0000-4000-8000-000000000105', 'completed', 4,
    '00000000-0000-4000-8000-000000000105', '00000000-0000-4000-8000-000000000106',
    'SERIE-A1 / W007_classic',
    '{"key":"SERIE-A1 / W007_classic","card_id":"W007","style":"classic","set":"A1","rarity":4,"name":"Future card"}',
    'SERIE-A1 / W008_classic',
    '{"key":"SERIE-A1 / W008_classic","card_id":"W008","style":"classic","set":"A1","rarity":4,"name":"Future card"}',
    16, 4, '2027-01-20 09:00:00', '2027-01-20 11:00:00', '2027-01-21 09:00:00',
    '2027-01-20 09:00:00', '2027-01-20 11:00:00', '2027-01-20 11:00:00'
  ),
  (
    '20000000-0000-4000-8000-000000000106', 'completed', 5,
    '00000000-0000-4000-8000-000000000106', '00000000-0000-4000-8000-000000000105',
    'SERIE-A1 / W009_classic',
    '{"key":"SERIE-A1 / W009_classic","card_id":"W009","style":"classic","set":"A1","rarity":5,"name":"Future card"}',
    'SERIE-A1 / W010_classic',
    '{"key":"SERIE-A1 / W010_classic","card_id":"W010","style":"classic","set":"A1","rarity":5,"name":"Future card"}',
    25, 5, '2027-02-20 09:00:00', '2027-02-20 11:00:00', '2027-02-21 09:00:00',
    '2027-02-20 09:00:00', '2027-02-20 11:00:00', '2027-02-20 11:00:00'
  );

-- Booster openings ----------------------------------------------------------
WITH RECURSIVE n(i) AS (
  SELECT 1
  UNION ALL
  SELECT i + 1 FROM n WHERE i < 120
)
INSERT OR REPLACE INTO booster_openings (
  uuid, code, set_id, opened_at, godpack, cards, created_at
)
SELECT
  printf('00000000-0000-4000-8000-%012d', ((i - 1) % 60) + 1),
  printf('TESTUSERBDD-pack-%03d', i),
  CASE i % 3 WHEN 1 THEN 'A1' WHEN 2 THEN 'A2' ELSE 'A3' END,
  printf('2026-%02d-%02dT%02d:00:00.000Z', 1 + ((i - 1) % 11), 1 + ((i - 1) % 27), i % 24),
  CASE WHEN i % 19 = 0 THEN 1 ELSE 0 END,
  printf(
    '["SERIE-A1 / W%03d_classic","SERIE-A1 / W%03d_foil","SERIE-A2 / W%03d_classic","SERIE-A2 / W%03d_foil","SERIE-A3 / W%03d_classic"]',
    ((i - 1) % 200) + 1, ((i - 1) % 200) + 2,
    ((i - 1) % 200) + 3, ((i - 1) % 200) + 4,
    ((i - 1) % 200) + 5
  ),
  printf('2026-%02d-%02dT%02d:00:00.000Z', 1 + ((i - 1) % 11), 1 + ((i - 1) % 27), i % 24)
FROM n;

INSERT OR REPLACE INTO booster_openings (uuid, code, set_id, opened_at, godpack, cards, created_at)
VALUES
  (
    '00000000-0000-4000-8000-000000000101', 'TESTUSERBDD-old-101', 'A1',
    '2025-06-01T10:00:00.000Z', 0,
    '["SERIE-A1 / W001_classic","SERIE-A1 / W002_classic","SERIE-A1 / W003_classic","SERIE-A1 / W004_classic","SERIE-A1 / W005_classic"]',
    '2025-06-01T10:00:00.000Z'
  ),
  (
    '00000000-0000-4000-8000-000000000102', 'TESTUSERBDD-old-102', 'A2',
    '2025-06-02T10:00:00.000Z', 0,
    '["SERIE-A2 / W001_classic","SERIE-A2 / W002_classic","SERIE-A2 / W003_classic","SERIE-A2 / W004_classic","SERIE-A2 / W005_classic"]',
    '2025-06-02T10:00:00.000Z'
  ),
  (
    '00000000-0000-4000-8000-000000000105', 'TESTUSERBDD-future-105', 'A3',
    '2027-01-20T10:00:00.000Z', 0,
    '["SERIE-A3 / W001_classic","SERIE-A3 / W002_classic","SERIE-A3 / W003_classic","SERIE-A3 / W004_classic","SERIE-A3 / W005_classic"]',
    '2027-01-20T10:00:00.000Z'
  ),
  (
    '00000000-0000-4000-8000-000000000106', 'TESTUSERBDD-future-106', 'A1',
    '2027-02-20T10:00:00.000Z', 0,
    '["SERIE-A1 / W006_classic","SERIE-A1 / W007_classic","SERIE-A1 / W008_classic","SERIE-A1 / W009_classic","SERIE-A1 / W010_classic"]',
    '2027-02-20T10:00:00.000Z'
  );

-- Friend picks --------------------------------------------------------------
-- The code is the one of an opening owned by `owner_uuid`, because the worker
-- refuses a pick that does not match a real opening.
WITH RECURSIVE n(i) AS (
  SELECT 1
  UNION ALL
  SELECT i + 1 FROM n WHERE i < 60
)
INSERT OR REPLACE INTO booster_picks (
  picker_uuid, code, owner_uuid, card_key, card_name,
  card_rarity, xp, picked_at, read_at
)
SELECT
  printf('00000000-0000-4000-8000-%012d', i),
  printf('TESTUSERBDD-pack-%03d', ((i + 7) % 60) + 1),
  printf('00000000-0000-4000-8000-%012d', ((i + 7) % 60) + 1),
  printf('SERIE-A1 / W%03d_classic', i),
  printf('TESTUSERBDD pick %02d', i),
  1 + ((i - 1) % 6),
  2 + ((i - 1) % 6),
  printf('2026-%02d-%02dT%02d:30:00.000Z', 1 + ((i - 1) % 11), 1 + ((i - 1) % 27), i % 24),
  CASE
    WHEN i % 2 = 0
      THEN printf('2026-%02d-%02dT%02d:45:00.000Z', 1 + ((i - 1) % 11), 1 + ((i - 1) % 27), i % 24)
  END
FROM n;

INSERT OR REPLACE INTO booster_picks (
  picker_uuid, code, owner_uuid, card_key, card_name,
  card_rarity, xp, picked_at, read_at
)
VALUES
  (
    '00000000-0000-4000-8000-000000000101', 'TESTUSERBDD-old-102',
    '00000000-0000-4000-8000-000000000102', 'SERIE-A2 / W001_classic',
    'Old pick', 3, 4, '2025-06-03T10:00:00.000Z', '2025-06-03T10:05:00.000Z'
  ),
  (
    '00000000-0000-4000-8000-000000000106', 'TESTUSERBDD-future-105',
    '00000000-0000-4000-8000-000000000105', 'SERIE-A3 / W001_classic',
    'Future pick', 2, 3, '2027-01-21T10:00:00.000Z', NULL
  );

-- Online saves --------------------------------------------------------------
INSERT OR REPLACE INTO saves (id, uuid, save_blob, byte_size, created_at)
VALUES
  (9001, '00000000-0000-4000-8000-000000000001', 'TESTUSERBDD save 01', length('TESTUSERBDD save 01'), '2026-01-15 10:00:00'),
  (9002, '00000000-0000-4000-8000-000000000002', 'TESTUSERBDD save 02', length('TESTUSERBDD save 02'), '2026-02-15 10:00:00'),
  (9003, '00000000-0000-4000-8000-000000000003', 'TESTUSERBDD save 03', length('TESTUSERBDD save 03'), '2026-03-15 10:00:00'),
  (9004, '00000000-0000-4000-8000-000000000004', 'TESTUSERBDD save 04', length('TESTUSERBDD save 04'), '2026-04-15 10:00:00'),
  (9005, '00000000-0000-4000-8000-000000000005', 'TESTUSERBDD save 05', length('TESTUSERBDD save 05'), '2026-05-15 10:00:00'),
  (9006, '00000000-0000-4000-8000-000000000006', 'TESTUSERBDD save 06', length('TESTUSERBDD save 06'), '2026-06-15 10:00:00'),
  (9007, '00000000-0000-4000-8000-000000000007', 'TESTUSERBDD save 07', length('TESTUSERBDD save 07'), '2026-07-15 10:00:00'),
  (9008, '00000000-0000-4000-8000-000000000008', 'TESTUSERBDD save 08', length('TESTUSERBDD save 08'), '2026-08-15 10:00:00'),
  (9009, '00000000-0000-4000-8000-000000000009', 'TESTUSERBDD save 09', length('TESTUSERBDD save 09'), '2026-09-15 10:00:00'),
  (9010, '00000000-0000-4000-8000-000000000010', 'TESTUSERBDD save 10', length('TESTUSERBDD save 10'), '2026-10-15 10:00:00'),
  (9011, '00000000-0000-4000-8000-000000000011', 'TESTUSERBDD save 11', length('TESTUSERBDD save 11'), '2026-11-15 10:00:00'),
  (9012, '00000000-0000-4000-8000-000000000012', 'TESTUSERBDD save 12', length('TESTUSERBDD save 12'), '2026-12-01 10:00:00');

-- Public personal recaps ------------------------------------------------------
-- One row per (year, uuid), exactly what the Share button writes. The 2026 row
-- exercises the normal link; the 2027 row fills the year picker of a visitor.
-- Player 01 owns both, with auth code TEST000000000001.
INSERT OR REPLACE INTO yearlyrecap_user (year, uuid, generated_at, payload)
VALUES
  (
    2026,
    '00000000-0000-4000-8000-000000000001',
    '2026-12-06T00:00:00.000Z',
    '{"version":1,"year":2026,"generatedAt":"2026-12-06T00:00:00.000Z","period":{"from":"2026-01-01","to":"2026-12-06"},"profile":{"name":"TESTUSERBDD Player 01","title":"","titleText":"Sans titre","icon":"assets/img/profile/default/minecards.png","photo":"","level":12,"progress":0.45},"counters":{"boosters":128,"blocks":640,"trades":24,"likesSent":37,"godpacks":4,"distinctCards":86,"crafts":12,"sparksEarned":920,"picks":18,"days":42,"bestfriendXp":420,"boostersBySet":{"A1":52,"A2":44,"A3":32},"picksByRarity":{"1":6,"2":5,"3":4,"4":3},"tradesByRarity":{"1":7,"2":6,"3":5,"4":4,"5":2},"friendXp":{"00000000-0000-4000-8000-000000000002":320,"00000000-0000-4000-8000-000000000003":210,"00000000-0000-4000-8000-000000000004":150,"00000000-0000-4000-8000-000000000005":90,"00000000-0000-4000-8000-000000000006":40}},"friends":[{"uuid":"00000000-0000-4000-8000-000000000002","name":"TESTUSERBDD Player 02","avatar":"assets/img/profile/default/steve.png","xp":320},{"uuid":"00000000-0000-4000-8000-000000000003","name":"TESTUSERBDD Player 03","avatar":"assets/img/profile/default/alex.png","xp":210},{"uuid":"00000000-0000-4000-8000-000000000004","name":"TESTUSERBDD Player 04","avatar":"assets/img/profile/default/minecards.png","xp":150},{"uuid":"00000000-0000-4000-8000-000000000005","name":"TESTUSERBDD Player 05","avatar":"assets/img/profile/default/steve.png","xp":90},{"uuid":"00000000-0000-4000-8000-000000000006","name":"TESTUSERBDD Player 06","avatar":"assets/img/profile/default/alex.png","xp":40}],"stars":5}'
  ),
  (
    2027,
    '00000000-0000-4000-8000-000000000001',
    '2027-12-06T00:00:00.000Z',
    '{"version":1,"year":2027,"generatedAt":"2027-12-06T00:00:00.000Z","period":{"from":"2027-01-01","to":"2027-12-06"},"profile":{"name":"TESTUSERBDD Player 01","title":"","titleText":"Sans titre","icon":"assets/img/profile/default/minecards.png","photo":"","level":14,"progress":0.2},"counters":{"boosters":17,"blocks":85,"trades":3,"likesSent":9,"godpacks":1,"distinctCards":22,"crafts":2,"sparksEarned":140,"picks":4,"days":11,"bestfriendXp":180,"boostersBySet":{"A2":10,"A3":7},"picksByRarity":{"2":2,"3":1,"4":1},"tradesByRarity":{"2":2,"3":1},"friendXp":{"00000000-0000-4000-8000-000000000002":180,"00000000-0000-4000-8000-000000000003":90}},"friends":[{"uuid":"00000000-0000-4000-8000-000000000002","name":"TESTUSERBDD Player 02","avatar":"assets/img/profile/default/steve.png","xp":180},{"uuid":"00000000-0000-4000-8000-000000000003","name":"TESTUSERBDD Player 03","avatar":"assets/img/profile/default/alex.png","xp":90}],"stars":4}'
  );

-- Smoke check ---------------------------------------------------------------
SELECT
  (SELECT COUNT(*) FROM cards WHERE username LIKE '%TESTUSERBDD%') AS cards,
  (SELECT COUNT(*) FROM like_daily_target WHERE liker_uuid GLOB '00000000-0000-4000-8000-*') AS likes,
  (SELECT COUNT(*) FROM trades WHERE initiator_uuid GLOB '00000000-0000-4000-8000-*') AS trades,
  (SELECT COUNT(*) FROM booster_openings WHERE uuid GLOB '00000000-0000-4000-8000-*') AS openings,
  (SELECT COUNT(*) FROM booster_picks WHERE picker_uuid GLOB '00000000-0000-4000-8000-*') AS picks,
  (SELECT COUNT(*) FROM saves WHERE uuid GLOB '00000000-0000-4000-8000-*') AS saves,
  (SELECT COUNT(*) FROM yearlyrecap_user WHERE uuid GLOB '00000000-0000-4000-8000-*') AS shared;
