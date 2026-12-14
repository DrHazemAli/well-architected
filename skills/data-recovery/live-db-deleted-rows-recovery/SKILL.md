---
name: live-db-deleted-rows-recovery
description: Use when production rows or tables were accidentally deleted, the last backup predates the loss and WAL or binlogs cover the gap, to restore them without downtime.
license: MIT
metadata:
  category: data-recovery
  version: "1.0.0"
  tags: "postgresql, mysql, point-in-time-recovery, wal, binlog, backup-restore, data-recovery, incident-response, gdpr"
---

# Recovering deleted production rows from logs, without downtime

**Version:** 1.0 (2026-12-13)
**Applies to:** PostgreSQL 12+ (docs cited are v18), MySQL 8.0 / 8.4 (and 5.7 where noted)
**Contents:** 0 Core idea · 1 First 15 minutes · 2–6 The five phases · 7 Afterwards ·
Tools · Standards · Example workflow · Decision checklist · References

Worked example used throughout: `users` held about 10M rows and was deleted. The last
full backup covers users up to about 8M. WAL (PostgreSQL) or binary logs (MySQL) are
intact from that backup up to the deletion. The site is live and new users keep signing up.
Goal: bring back the missing ~2M users and all their child rows, never overwrite
anything written after the incident, and never take production offline.

Placeholders look like `<THIS>`. Replace every one before running anything.
Nothing here runs against production until it has run end to end on a clone first.

---

## 0. The core idea in one paragraph

Never restore over production. Build a separate clone, roll it forward from the backup
through the logs to the instant *before* the destructive statement, and stop. That clone
now holds the full pre-incident state. Compute the exact set of rows that exist on the clone
but are missing on production, decide what to do with each one (restore as is, give it a
new ID, attach it to an account the person re-created, or skip it), then merge those rows
into production in small, throttled, idempotent batches, parents before children,
with all constraints left switched on.

---

## 1. First 15 minutes: stop the damage and keep the evidence

Do these before any analysis. Most unrecoverable losses happen here, not later.

1. **Stop the writer.** Kill the job, migration or session that ran the delete; revoke the
   role or key it used. If a scheduled job did it, disable the schedule.
2. **Do not "fix" production by restoring the backup over it.** That would destroy every
   write made since the backup, including post-incident signups.
3. **Freeze log retention so the gap cannot be purged.**
   - PostgreSQL: pause anything that prunes the WAL archive (`archive_cleanup_command`,
     pgBackRest/WAL-G/Barman retention jobs, S3 lifecycle rules). Confirm `archive_command`
     is still succeeding (`SELECT * FROM pg_stat_archiver;` → `failed_count`, `last_failed_wal`).
   - MySQL: `SET PERSIST binlog_expire_logs_auto_purge = OFF;` (documented in 8.4; on older versions raise `binlog_expire_logs_seconds` instead, since `0` there also stops auto purge). Purges also
     happen at startup and on every log flush, so do this before restarting anything.
     Stop any cron that runs `PURGE BINARY LOGS`.
4. **Copy the logs off the host** (archive bucket + a second location), and checksum them.
   GitLab's 2017 outage is the reference case for "the backups we thought we had did not
   exist": verify the files you will depend on are actually present and readable now.
5. **Snapshot current production** (storage snapshot or a fresh base backup). This is your
   rollback point if the backfill itself goes wrong.
6. **Check for a faster source first.** A delayed replica (MySQL `SOURCE_DELAY`, PostgreSQL
   `recovery_min_apply_delay`) that has not yet applied the delete can be paused and used as
   the clone directly. Normal replicas already applied the delete and are useless for this.
7. **Write down facts with times (UTC):** when the delete ran, which statement, which tables,
   whether `ON DELETE CASCADE` fired, and what production's ID sequence did afterwards.
8. **Name one incident lead and one scribe.** Every production statement gets read aloud
   with the hostname. (GitLab's data loss came from a command run on the wrong host.)

### Decide which scenario you are in (this changes everything downstream)

| | Scenario A: rows deleted, DB kept running | Scenario B: DB dropped/rebuilt from the 8M backup |
|---|---|---|
| Production ID sequence | Untouched, already past 10M | **May have restarted near 8M** |
| New signups' IDs | > 10M, no overlap with lost range | **May reuse IDs in 8M–10M → real PK collisions** |
| Recovery | Re-insert with original IDs | Needs an ID remap table for every collided parent and child |

Check: `SELECT min(id), max(id), count(*) FROM <USERS> WHERE created_at > '<INCIDENT_TS>';`
If any post-incident user has an ID ≤ the clone's max ID, you are in scenario B.
In scenario B, first bump the sequence far past the clone's max (step 4.2) to stop new collisions.

---

## 2. Phase 1: point-in-time recovery on an isolated clone

The clone must be on separate hosts, with no route to production writes, and **must not
archive into the production WAL archive or ship binlogs anywhere**.

### 2A. PostgreSQL

**Find the exact stopping point.** Time is fine if you know it to the second, but the
transaction ID of the destructive statement is exact.

```bash
# Run against COPIED/archived WAL, not the live pg_wal (pg_waldump can mislead on a running server).
pg_waldump -p <WAL_COPY_DIR> -t <TIMELINE> \
  -s <LSN_A_FEW_MINUTES_BEFORE> -e <LSN_A_FEW_MINUTES_AFTER> \
  -r Heap -r Transaction -r Storage | less
# Look for a burst of DELETE records on the users relation (or Storage/Smgr records for DROP/TRUNCATE),
# note their xid, then confirm with:
pg_waldump -p <WAL_COPY_DIR> -x <XID> | tail
```

**Restore and replay** (docs procedure, section 25.3.5):

```bash
# On the clone host, server stopped, empty data directory:
# 1. restore the base backup (with correct ownership/permissions), plus tablespaces
# 2. empty pg_wal/ in the restored copy (files from the backup are stale)
# 3. postgresql.conf on the clone:
cat >> "$PGDATA/postgresql.conf" <<'EOF'
restore_command = 'cp <ARCHIVE_DIR>/%f %p'      # must return non-zero when a file is missing
recovery_target_xid = '<XID_OF_DESTRUCTIVE_TXN>'
recovery_target_inclusive = off                  # stop just BEFORE that transaction (default is on!)
# alternative: recovery_target_time = '<YYYY-MM-DD HH:MM:SS+00>'  (numeric UTC offset, not 'EEST')
recovery_target_action = 'pause'                 # inspect before deciding
hot_standby = on                                 # without it, 'pause' behaves like 'shutdown'
archive_mode = off                               # never write into prod's archive
EOF
touch "$PGDATA/recovery.signal"
pg_ctl -D "$PGDATA" start
```

Notes from the docs:
- `recovery_target_inclusive` defaults to `on`, which would *include* the delete. Set `off`.
- Transaction IDs are assigned at start but commit in a different order; `recovery_target_xid`
  recovers transactions that committed before the target.
- The target must be after the end of the base backup.
- With `pause`, the clone is read-only and queryable. If it stopped too early, shut down, move
  the target later, and start again. You can **extract directly from the paused clone**; there is
  no need to promote it. If you do promote, it starts a new timeline.

Sanity check on the paused clone:
```sql
SELECT count(*), max(id) FROM <USERS>;           -- expect ≈10M
SELECT pg_last_wal_replay_lsn(), pg_is_wal_replay_paused();
```

### 2B. MySQL

1. Restore the backup onto the clone. Take the binlog file and position the backup corresponds to
   **from the backup's own metadata** (e.g. `xtrabackup_binlog_info`, MySQL Enterprise Backup
   metadata, or the `CHANGE ... SOURCE_LOG_POS` line in a `mysqldump --source-data` file).
   The docs warn that the position InnoDB prints after restart is *not* reliable for this.
2. Make sure the clone does not write its own binlogs back into any replication chain
   (start it with `--skip-log-bin` or `--disable-log-bin`, `--skip-replica-start`).
3. Locate the destructive event. Use datetimes **only to find positions**:

```bash
mysqlbinlog --start-datetime="<T-5min>" --stop-datetime="<T+5min>" \
  --verbose --base64-output=DECODE-ROWS <BINLOG_FILE> \
  | grep -n -B5 -A5 -E "DELETE FROM .*<USERS>|DROP TABLE|TRUNCATE"
# Note the "# at <POS>" line that starts the destructive event group (the BEGIN / Gtid / Table_map
# before it, not the middle of the rows). That is <STOP_POS>.
```

4. Replay by **positions** (the docs say datetime ranges risk missing events):

```bash
# Files strictly before the incident file: replay whole, starting at the backup position
mysqlbinlog --start-position=<BACKUP_POS> <FIRST_BINLOG> <MIDDLE_BINLOGS...> > /tmp/replay_part1.sql
# The incident file: replay up to, but not including, the destructive event
mysqlbinlog --stop-position=<STOP_POS> <INCIDENT_BINLOG> > /tmp/replay_part2.sql
# (If the backup position is inside the incident file itself, use both
#  --start-position=<BACKUP_POS> and --stop-position=<STOP_POS> on that one file.)
mysql -u <ADMIN> -p < /tmp/replay_part1.sql && mysql -u <ADMIN> -p < /tmp/replay_part2.sql
```

`--start-position` applies to the first file named and `--stop-position` to the last; when the
range spans several files, run one `mysqlbinlog` with all files listed or split it as above. If
`gtid_mode=ON`, confirm the GTID behavior of your replay on the clone first (the clone must not
already contain those GTIDs, or they are skipped silently). *No single official GTID-aware
recipe for this was found; test it on the clone.*

**About binlog2sql** (github.com/danfengcao/binlog2sql): it generates reverse SQL ("flashback")
from ROW binlogs, so a `DELETE` becomes `INSERT`s. Use it only as an alternative to full replay when:
- the incident was a `DELETE` or `UPDATE`. It **cannot** recover `DROP TABLE` or `TRUNCATE`,
  because those binlog events carry no row data;
- `binlog_format=ROW` and `binlog_row_image=FULL` were set at the time;
- a MySQL server is running to read from (no offline mode), with
  `SELECT, REPLICATION SLAVE, REPLICATION CLIENT` granted;
- your MySQL version works with it: the README lists 5.6/5.7 as tested; Percona reports
  MySQL 8 works with `pymysql==0.9.3`. It does not support encrypted or compressed binlogs.
```bash
python binlog2sql.py -h<HOST> -P<PORT> -u<USER> -p'<PW>' -d<DB> -t <USERS> <CHILD_TABLES...> \
  --start-file='<INCIDENT_BINLOG>' --start-position=<START_OF_DELETE> --stop-position=<END_OF_DELETE> \
  -B --only-dml --sql-type DELETE > flashback.sql
```
Even then, load `flashback.sql` into the **clone or a staging schema**, never straight into
production: the merge rules in phases 3–4 still apply.

---

## 3. Phase 2: extract exactly the missing rows

### 3.1 Compute the delta by comparison, not by ID range
IDs are not contiguous (sequences have gaps by design), the deletion may not match a clean
range, and in scenario B production reused some of those IDs. So build the set as
"on the clone, before the incident, but not on production now":

```sql
-- On the clone: dump candidate IDs; on prod: dump current IDs; diff them offline,
-- or load the clone's IDs into a staging table on prod and anti-join there:
SELECT c.id FROM recovery.clone_user_ids c
LEFT JOIN public.<USERS> p ON p.id = c.id
WHERE p.id IS NULL;                         -- scenario A: these are the missing users
```
In scenario B, compare on the natural key and original `created_at` as well, because an ID
match on prod may be a different, newer person.

### 3.2 Find every dependent table, not just the ones you remember
PostgreSQL:
```sql
SELECT conrelid::regclass AS child, confrelid::regclass AS parent,
       pg_get_constraintdef(oid) AS def
FROM pg_constraint WHERE contype = 'f'
ORDER BY parent, child;      -- walk this recursively from <USERS>
```
MySQL:
```sql
SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
FROM information_schema.KEY_COLUMN_USAGE
WHERE REFERENCED_TABLE_SCHEMA = '<DB>' AND REFERENCED_TABLE_NAME IS NOT NULL;
```
Then add the tables that reference users **without** a declared FK (polymorphic
`owner_type/owner_id`, `created_by` columns, JSON blobs, audit tables). Grep the codebase.
Decide table by table which to restore. **Do not restore** session, refresh-token,
password-reset or one-time-code tables: those should start clean.

### 3.3 Export from the clone
PostgreSQL (from the paused, read-only clone):
```sql
\copy (SELECT * FROM <USERS> WHERE id IN (SELECT id FROM recovery.missing_user_ids)) TO 'users.csv' CSV HEADER
\copy (SELECT o.* FROM <ORDERS> o JOIN recovery.missing_user_ids m ON m.id = o.user_id) TO 'orders.csv' CSV HEADER
-- repeat per child, following the FK tree depth-first
```
MySQL:
```bash
mysqldump --single-transaction --no-create-info --skip-triggers \
  --where="id IN (SELECT id FROM recovery.missing_user_ids)" <DB> <USERS> > users.sql
# for children, --where="user_id IN (SELECT id FROM recovery.missing_user_ids)"
```
Record row counts per table at export time; you will reconcile against them in phase 5.

---

## 4. Phase 3: protect post-incident users and decide every collision

### 4.1 Load the delta into an isolated staging schema on production
```sql
CREATE SCHEMA IF NOT EXISTS recovery;          -- MySQL: CREATE DATABASE recovery;
CREATE TABLE recovery.users  (LIKE public.<USERS> INCLUDING DEFAULTS);   -- no FKs, no triggers
CREATE TABLE recovery.orders (LIKE public.<ORDERS> INCLUDING DEFAULTS);
-- load with \copy / LOAD DATA, off-peak, then ANALYZE
```

### 4.2 Sequences and AUTO_INCREMENT
- **Scenario A:** the live sequence is already beyond every recovered ID; re-inserting lower IDs
  with explicit values does not move it. Just confirm `last_value > max(recovered id)`.
- **Scenario B:** jump it well past both the clone's max and prod's max, with headroom
  (GitLab bumped sequences by 100,000 after its restore). Never move a sequence *down*.

PostgreSQL:
```sql
SELECT setval('<USERS_ID_SEQ>',
  GREATEST((SELECT max(id) FROM public.<USERS>),
           (SELECT max(id) FROM recovery.users),
           (SELECT last_value FROM <USERS_ID_SEQ>)) + <HEADROOM>);   -- e.g. 1000000
```
`setval` takes effect immediately for all sessions and is **not undone by ROLLBACK**. Repeat
for every child table's sequence in scenario B.

MySQL: `ALTER TABLE <USERS> AUTO_INCREMENT = <NEW_VALUE>;` can only *raise* the counter
above the current maximum; the value persists across restarts (8.0+). Inserting an explicit ID
above the counter also raises it. Run the `ALTER` off-peak and check it is an in-place change
on your version.

### 4.3 Build the ID map and make the hard decisions before inserting anything
```sql
CREATE TABLE recovery.user_map (
  old_id    bigint PRIMARY KEY,
  new_id    bigint,
  action    text NOT NULL,   -- restore_same_id | restore_new_id | attach_existing | park | skip
  reason    text,
  done_at   timestamptz       -- set by the backfill; makes reruns resume where they stopped
);
```

Rules, in order:
1. **skip**: the person asked to be erased (GDPR Art. 17 or your own deletion policy) after
   the backup was taken, or closed their account on purpose before the incident. Check your
   erasure-request log and support tickets. The EDPB's 2025 coordinated report says controllers
   should keep track of erasure requests and re-apply them on restored systems.
2. **attach_existing** or **park**: a post-incident account has the same natural key.
   Match on a normalized key (`lower(trim(email))`, and whatever your app treats as identity:
   phone in E.164, OAuth `provider+subject`). This is a **product and legal decision, not a
   SQL default**: the person may have re-registered deliberately, the email may now belong to
   someone else (recycled company addresses), and merging moves old orders/messages into the
   new account. Safe default: **park** these rows, restore nothing for them automatically,
   and resolve them through a support flow ("we found your earlier account, link it?").
3. **restore_new_id**: scenario B only, when the old ID is now taken by a different post-incident
   user. `new_id = nextval(...)` after the bump in 4.2.
4. **restore_same_id**: everything else.

Also check **every other unique constraint**, not only the PK: usernames, referral codes,
external IDs (payment-provider customer IDs), API key hashes. A recovered row that collides on
any of them needs an explicit decision too. Don't rely on `ON CONFLICT DO NOTHING` /
`INSERT IGNORE` to make these decisions silently.

Child tables in scenario B also need maps (`recovery.order_map`) if their own PKs collided.

### 4.4 Side effects to neutralize before the backfill
- **Triggers** on the live tables that send email, enqueue jobs, call webhooks or write
  audit/outbox rows. Recovered users must not get "Welcome!" emails.
- **CDC / logical replication / Debezium / outbox consumers** will see the inserts as new events.
  Tag recovery inserts (e.g. a `restored_at` or `source='incident-<ID>'` column, or a
  session-level marker the consumers filter on) and coordinate with the consumer owners.
- Prefer suppressing these in the application or consumer. Do **not** use
  `session_replication_role = replica` or `ALTER TABLE ... DISABLE TRIGGER ALL` on production:
  in PostgreSQL that also stops the internal triggers that enforce foreign keys, and
  `DISABLE TRIGGER` takes a SHARE ROW EXCLUSIVE lock on a live table. If you must disable one
  user trigger, use `DISABLE TRIGGER <NAME>`, scoped and brief.
- **Auth**: restored password hashes are the users' real old passwords; keep them unless your
  policy says to force a reset. Restore no sessions or tokens. Consider notifying users whose
  accounts come back.
- **Things the database can't restore**: files deleted from object storage by app hooks, rows in
  search indexes and caches, records at third parties (payments, email lists). Re-index the
  restored users after the merge.

---

## 5. Phase 4: throttled, idempotent backfill into production

### 5.1 Keep the constraints on
You do not need `NOT VALID`, deferred constraints or `foreign_key_checks=0` for this job:
parents go in before children, so every FK is satisfied at insert time. Keeping FKs on is what
proves the data is consistent.

When those tools *do* apply:
- PostgreSQL `NOT VALID` exists for adding a **new** FK/CHECK/NOT NULL constraint without a full
  scan, followed later by `VALIDATE CONSTRAINT` (SHARE UPDATE EXCLUSIVE lock, doesn't block
  writes). Dropping and re-adding an existing FK during an incident is extra risk: `ADD FOREIGN
  KEY` takes SHARE ROW EXCLUSIVE on **both** tables.
- `SET CONSTRAINTS ALL DEFERRED` only affects constraints declared `DEFERRABLE`; most FKs aren't.
- MySQL has no `NOT VALID`. `SET SESSION foreign_key_checks=0` skips checks and turning it back
  on does **not** re-check rows inserted meanwhile. Don't use it on production for this.

### 5.2 Insert parents, then children, in small committed batches
Batch size and pause are **starting points, not rules**. Start around 1,000 rows and 100 ms,
then adjust from what you measure: replica lag, lock waits, p95 query latency. Stop
automatically if lag passes a threshold.

PostgreSQL (11+, procedures may `COMMIT` between batches):
```sql
CREATE OR REPLACE PROCEDURE recovery.backfill_users(batch int DEFAULT 1000, pause_s float DEFAULT 0.1)
LANGUAGE plpgsql AS $$
DECLARE rows_done int; lag interval;
BEGIN
  LOOP
    WITH next AS (
      SELECT m.old_id, m.new_id FROM recovery.user_map m
      WHERE m.action IN ('restore_same_id','restore_new_id') AND m.done_at IS NULL
      ORDER BY m.old_id LIMIT batch FOR UPDATE SKIP LOCKED
    ), ins AS (
      INSERT INTO public.<USERS> (id, email, <OTHER_COLS>)
      -- add OVERRIDING SYSTEM VALUE here if id is GENERATED ALWAYS AS IDENTITY
      SELECT n.new_id, u.email, <u.OTHER_COLS>
      FROM next n JOIN recovery.users u ON u.id = n.old_id
      ON CONFLICT (id) DO NOTHING          -- idempotency for reruns only; collisions were decided in 4.3
      RETURNING id
    )
    UPDATE recovery.user_map m SET done_at = now()
    FROM next n WHERE m.old_id = n.old_id;
    GET DIAGNOSTICS rows_done = ROW_COUNT;
    COMMIT;
    EXIT WHEN rows_done = 0;
    SELECT max(replay_lag) INTO lag FROM pg_stat_replication;
    IF lag > interval '<MAX_LAG e.g. 5 seconds>' THEN PERFORM pg_sleep(5); END IF;
    PERFORM pg_sleep(pause_s);
  END LOOP;
END $$;
CALL recovery.backfill_users(1000, 0.1);
```
Children follow the same pattern, joining through the map so the FK points at the right parent:
```sql
INSERT INTO public.<ORDERS> (id, user_id, <COLS>)
SELECT o.id, m.new_id, <o.COLS>
FROM recovery.orders o
JOIN recovery.user_map m ON m.old_id = o.user_id
WHERE m.action IN ('restore_same_id','restore_new_id' /*, 'attach_existing' only if approved */)
  AND o.id > <LAST_DONE_ID> ORDER BY o.id LIMIT 1000
ON CONFLICT (id) DO NOTHING;
```
Run tables strictly in FK dependency order (parents → children → grandchildren).

PostgreSQL facts that matter here:
- `ON CONFLICT DO NOTHING` handles unique and exclusion violations only, never FK or NOT NULL
  errors; only `NOT DEFERRABLE` constraints act as arbiters; skipped rows don't appear in `RETURNING`.
- Explicit IDs into a `GENERATED ALWAYS` identity column need `OVERRIDING SYSTEM VALUE`.

MySQL equivalent, driven by a script loop (one statement per transaction, autocommit on):
```sql
INSERT INTO <USERS> (id, email, <COLS>)
SELECT m.new_id, u.email, <u.COLS>
FROM recovery.user_map m JOIN recovery.users u ON u.id = m.old_id
WHERE m.action IN ('restore_same_id','restore_new_id')
  AND m.old_id > <LAST_OLD_ID> ORDER BY m.old_id LIMIT 1000
ON DUPLICATE KEY UPDATE id = id;      -- no-op on rerun
```
Prefer `ON DUPLICATE KEY UPDATE id = id` (or an anti-join) over `INSERT IGNORE`: per the MySQL
manual, `IGNORE` also turns data-conversion errors into warnings and inserts clipped or truncated
values. If you use it anyway, check `SHOW WARNINGS` after every batch and stop on anything but duplicates.
Throttle on replica lag (`SHOW REPLICA STATUS` → `Seconds_Behind_Source`, or
`performance_schema.replication_applier_status_by_worker`).

### 5.3 Rehearse the whole merge first
Run phases 3–5 against a **copy of current production** (restored from the snapshot in step 1.5)
before touching production. Time it, measure lag and lock waits, and run the phase 6 checks there.

---

## 6. Phase 5: verification

```sql
-- 1. Every mapped row landed (expect 0)
SELECT count(*) FROM recovery.user_map m
LEFT JOIN public.<USERS> u ON u.id = m.new_id
WHERE m.action IN ('restore_same_id','restore_new_id') AND u.id IS NULL;

-- 2. Counts reconcile with the clone, per table
--    clone_count - skipped - parked = restored  (compare with the counts recorded in 3.3)
SELECT action, count(*) FROM recovery.user_map GROUP BY action;

-- 3. No orphans (repeat for each child FK, including undeclared ones)
SELECT count(*) FROM public.<ORDERS> o
LEFT JOIN public.<USERS> u ON u.id = o.user_id
WHERE u.id IS NULL;

-- 4. Sequences ahead of data (PostgreSQL)
SELECT (SELECT last_value FROM <USERS_ID_SEQ>) > (SELECT max(id) FROM public.<USERS>) AS seq_ok;
-- MySQL
SELECT AUTO_INCREMENT FROM information_schema.TABLES
WHERE TABLE_SCHEMA = '<DB>' AND TABLE_NAME = '<USERS>';   -- must exceed max(id)

-- 5. No duplicate identities slipped in
SELECT lower(trim(email)), count(*) FROM public.<USERS> GROUP BY 1 HAVING count(*) > 1;

-- 6. Spot-check content against the clone (checksums of a sample)
SELECT md5(string_agg(u::text, '' ORDER BY id)) FROM public.<USERS> u WHERE id BETWEEN <A> AND <B>;
-- run the same on the clone for the same IDs
```
Also: check that no NOT VALID constraint is left unvalidated
(`SELECT conname FROM pg_constraint WHERE NOT convalidated;`), re-enable anything you disabled,
re-index search, restore normal log retention, and log in as a few restored users on staging and prod.

Keep the clone, the staging schema and the map until the incident review is closed.

---

## 7. Afterwards: make the next one cheaper

From GitLab's 2017 post-mortem, all of which apply here:
- Continuous WAL archiving / binlog shipping with PITR, not only nightly dumps.
- **Automated, regular restore tests**; a backup nobody has restored is a guess.
- Alerts when a backup or archive step fails (theirs failed silently into rejected email).
- Backup tool versions that match the server version.
- Restore speed measured in advance (their copy took ~18 hours on slow disks).
- A named owner for data durability; hostnames/environments shown clearly in shell prompts.
Add a delayed replica if minutes-old mistakes are a realistic risk, and require
`WHERE`/row-count guards (or two-person review) for destructive statements in production.

---

## Tools used in this skill

| Purpose | PostgreSQL | MySQL |
|---|---|---|
| Base backup + WAL/binlog archive | pgBackRest, WAL-G, Barman, `pg_basebackup` + `archive_command` | Percona XtraBackup, MySQL Enterprise Backup, `mysqldump --source-data` + binlog copy |
| Find the destructive event | `pg_waldump` | `mysqlbinlog --verbose --base64-output=DECODE-ROWS` |
| Point-in-time recovery on a clone | `recovery.signal` + `recovery_target_xid` / `_time` | `mysqlbinlog --start/--stop-position` piped to `mysql` |
| Row-level flashback (DELETE/UPDATE only) | (none built in; use PITR clone) | binlog2sql `-B` |
| Faster source if it exists | Delayed standby (`recovery_min_apply_delay`) | Delayed replica (`SOURCE_DELAY`) |
| Export the delta | `\copy ... TO` (psql) | `mysqldump --where`, `SELECT ... INTO OUTFILE` |
| Load into staging | `\copy ... FROM`, `COPY` | `LOAD DATA [LOCAL] INFILE` |
| Throttled backfill | PL/pgSQL procedure with `COMMIT` per batch (11+) | Script loop with autocommit; optionally Percona `pt-archiver` |
| Lag / load monitoring | `pg_stat_replication.replay_lag`, `pg_stat_activity`, `pg_locks` | `SHOW REPLICA STATUS`, `performance_schema` |
| Consistency checks | `md5(string_agg(...))` sample checksums | Percona `pt-table-checksum` (clone vs prod sample), `CHECKSUM TABLE` |
| Archive integrity | `pg_stat_archiver`, `sha256sum` on copied WAL | `sha256sum` on copied binlogs, `mysqlbinlog` read test |

Pin tool versions to the server's major version (a GitLab 2017 lesson: their `pg_dump`
silently failed because it was the wrong version).

---

## Standards and frameworks this skill follows

These set the *why* and the governance around the runbook; the docs in References set the *how*.

- **NIST SP 800-34 Rev. 1**, Contingency Planning Guide for Federal Information Systems:
  recovery objectives (RPO/RTO), documented and **tested** recovery procedures, post-event review.
- **ISO/IEC 27001:2022, Annex A control 8.13 (Information backup)**: backups must be taken
  and **regularly tested** according to an agreed backup policy.
- **ISO/IEC 27031**: ICT readiness for business continuity (detect, respond, recover, review).
- **ISO 22301**: business continuity management; the incident lead / scribe / review loop.
- **GDPR Art. 17 (right to erasure)** and the **EDPB CEF 2025 report**: erasure requests made
  after the backup must be re-applied to anything restored (rule 4.3.1 `skip`).
- **GDPR Art. 33/34**: if personal data was lost or exposed, assess whether this is a reportable
  personal-data breach (72-hour clock to the supervisory authority). Loss of availability counts.
- **Google SRE practices** (blameless post-mortems, "restore, not backup, is what matters"):
  the shape of section 7.
- **Principle of least privilege / two-person rule** for destructive production statements.

*Standards are cited for intent and governance. Check the exact clause wording against the
edition your organization is certified to.*

---

## Example workflow (worked end to end)

**Incident.** PostgreSQL 16, `public.users` (~10.1M rows) plus `orders`, `addresses`,
`user_settings`, `sessions`. At 2026-03-04 09:12:40 UTC a cleanup job ran
`DELETE FROM users WHERE last_login < now() - interval '30 days'` against production instead
of staging; `ON DELETE CASCADE` removed child rows. ~2.03M users gone. Nightly pgBackRest full
backup from 01:00 UTC covers ~8.0M users; WAL archive is continuous. Signups continue.

**T+0 to T+15 min (section 1)**
1. Job disabled, its DB role `NOLOGIN`. Incident lead and scribe named.
2. pgBackRest `expire` cron paused; `pg_stat_archiver.failed_count = 0` confirmed.
3. WAL from 01:00 to now copied to a second bucket, `sha256sum` manifest saved.
4. Storage snapshot of production taken (rollback point).
5. Scenario check: `SELECT min(id) FROM users WHERE created_at > '2026-03-04 09:12:40+00'`
   returns 10,104,882, above the clone's expected max. **Scenario A.**

**Phase 1: PITR clone (section 2A)**
6. `pg_waldump` over the copied WAL around 09:12 shows a burst of `Heap DELETE` records
   on `users` under xid 88,410,275.
7. New host: restore the 01:00 base backup, set
   `recovery_target_xid = '88410275'`, `recovery_target_inclusive = off`,
   `recovery_target_action = 'pause'`, `hot_standby = on`, `archive_mode = off`. Start.
8. Paused clone: `count(*) = 10,098,7xx`, `max(id) = 10,104,881`. Replay paused. Good.

**Phase 2: delta (section 3)**
9. Clone IDs loaded into `recovery.clone_user_ids` on prod; anti-join returns 2,031,5xx
   missing IDs (not exactly 2M, because IDs have gaps).
10. FK walk finds `orders`, `addresses`, `user_settings`, `sessions`; a code grep adds
    `audit_log.actor_id` (no FK). Decision: restore all but `sessions`.
11. `\copy` exports per table; row counts written to the incident doc.

**Phase 3: decisions (section 4)**
12. `user_map` built. Erasure log: 312 users asked to be deleted after 01:00 → `skip`.
13. 4,880 recovered emails match accounts created after 09:12 → `park` for a support flow.
14. Remaining ~2.026M → `restore_same_id`. Sequence already at 10.1M+; no `setval` needed.
15. Welcome-email trigger guarded with `IF NEW.restored_from IS NULL`; Debezium consumers told
    to drop events where `restored_from = 'INC-0304'`.

**Rehearsal (5.3)**
16. Whole merge run on a copy restored from the step-4 snapshot: 41 min at 1,000 rows /
    100 ms, peak replica lag 1.8 s. Verification queries clean.

**Phase 4: production backfill (section 5)**
17. `CALL recovery.backfill_users(1000, 0.1);` then `addresses`, `user_settings`, `orders`,
    `audit_log`, in FK order. Lag stayed under 3 s; one auto-pause at 5 s during a peak.

**Phase 5: verification (section 6)**
18. Missing-from-prod check = 0; `user_map` counts reconcile (restored + skipped + parked =
    clone delta); orphan checks = 0; duplicate-email check = 0; 500-row checksum sample matches.
19. Search re-indexed for restored users; WAL retention and the cleanup job's guard restored.

**Afterwards (section 7)**
20. Blameless post-mortem; cleanup jobs now need a `WHERE` row-count guard and run with a role
    that has no `DELETE` on `users`; quarterly automated restore test added; GDPR 33/34
    assessment recorded (no exposure, availability loss restored within the day).

*Numbers above are illustrative, to show the shape of a real run.*

---

## Decision checklist (quick view)

- [ ] Destructive job stopped, credentials revoked
- [ ] Log retention frozen, logs copied off host and checksummed
- [ ] Production snapshot taken
- [ ] Scenario A or B confirmed from real IDs
- [ ] Clone recovered to *just before* the destructive transaction and checked
- [ ] Delta computed by comparison; full FK tree (declared + undeclared) mapped
- [ ] Erasure requests, re-registrations and other unique keys decided row by row
- [ ] Sequences safe; side-effect triggers and CDC consumers handled
- [ ] Merge rehearsed on a prod copy; batch size tuned from measured lag
- [ ] Production merge done parents → children with constraints on
- [ ] Verification queries clean; retention and triggers restored

---

## References

### Official documentation and primary sources (read for this skill)

- PostgreSQL 18, Continuous Archiving and PITR: https://www.postgresql.org/docs/18/continuous-archiving.html
- PostgreSQL 18, WAL / Recovery Target settings: https://www.postgresql.org/docs/18/runtime-config-wal.html
- PostgreSQL 18, pg_waldump: https://www.postgresql.org/docs/18/pgwaldump.html
- PostgreSQL 18, ALTER TABLE (NOT VALID, VALIDATE CONSTRAINT, DISABLE TRIGGER): https://www.postgresql.org/docs/18/sql-altertable.html
- PostgreSQL 18, INSERT ... ON CONFLICT: https://www.postgresql.org/docs/18/sql-insert.html
- PostgreSQL 18, Sequence functions (setval): https://www.postgresql.org/docs/18/functions-sequence.html
- PostgreSQL 18, SET CONSTRAINTS: https://www.postgresql.org/docs/18/sql-set-constraints.html
- MySQL 8.4, PITR using event positions: https://dev.mysql.com/doc/refman/8.4/en/point-in-time-recovery-positions.html
- MySQL 8.4, INSERT (IGNORE, ON DUPLICATE KEY UPDATE): https://dev.mysql.com/doc/refman/8.4/en/insert.html
- MySQL 8.4, InnoDB AUTO_INCREMENT handling: https://dev.mysql.com/doc/refman/8.4/en/innodb-auto-increment-handling.html
- MySQL 8.4, FOREIGN KEY constraints (foreign_key_checks): https://dev.mysql.com/doc/refman/8.4/en/create-table-foreign-keys.html
- MySQL 8.4, Binary logging options (expiry, auto purge, format): https://dev.mysql.com/doc/refman/8.4/en/replication-options-binary-log.html
- binlog2sql README: https://github.com/danfengcao/binlog2sql
- Percona, binlog2sql and PITR: https://www.percona.com/blog/2020/07/09/binlog2sql-binlog-to-raw-sql-conversion-and-point-in-time-recovery/
- GitLab, Postmortem of database outage of January 31 (2017): https://about.gitlab.com/blog/postmortem-of-database-outage-of-january-31/
- EDPB, CEF 2025 report on the right to erasure (sec. 4.2.6, backups): https://www.edpb.europa.eu/system/files/2026-02/edpb_cef-report_2025_right-to-erasure_en.pdf

### Standards
- NIST SP 800-34 Rev. 1, Contingency Planning Guide: https://csrc.nist.gov/pubs/sp/800/34/r1/upd1/final
- ISO/IEC 27001:2022 (Annex A 8.13, Information backup): https://www.iso.org/standard/27001
- ISO/IEC 27031 (ICT readiness for business continuity): https://www.iso.org/standard/27031
- ISO 22301 (Business continuity management): https://www.iso.org/standard/75106.html
- GDPR (Art. 17, 33, 34): https://eur-lex.europa.eu/eli/reg/2016/679/oj
- Google SRE Book, Data Integrity chapter: https://sre.google/sre-book/data-integrity/

### Tools
- pgBackRest: https://pgbackrest.org/
- WAL-G: https://github.com/wal-g/wal-g
- Barman: https://pgbarman.org/
- Percona XtraBackup: https://docs.percona.com/percona-xtrabackup/
- Percona Toolkit (pt-table-checksum, pt-archiver): https://docs.percona.com/percona-toolkit/
