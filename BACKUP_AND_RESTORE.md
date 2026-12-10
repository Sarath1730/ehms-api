# EHMS PostgreSQL Backup & Restore Runbook

## 1. Create a Compressed Backup (`pg_dump`)
Run before any schema migration, bulk import, or exam-day allotment run:

```powershell
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
pg_dump -h localhost -p 5432 -U postgres -F c -b -v -f "ehms_backup_$timestamp.dump" ehms_db
```

## 2. Verify Backup Integrity (`pg_restore --list`)
```powershell
pg_restore --list ehms_backup_<timestamp>.dump | Select-Object -First 20
```

## 3. Restore to a Staging / Recovery Database
Create an empty target database first, then restore:

```powershell
createdb -h localhost -p 5432 -U postgres ehms_db_restore
pg_restore -h localhost -p 5432 -U postgres -d ehms_db_restore --clean --if-exists -v ehms_backup_<timestamp>.dump
```

## 4. Post-Restore Smoke Checks
1. Update `DATABASE_URL` to point to the restored database.
2. Run `npx prisma validate` in `ehms-api`.
3. Start `ehms-api` and verify `GET /api/health` returns `{ "status": "ok", "database": "connected" }`.
4. Verify row counts for `users`, `students`, `exams`, `room_allotments`, and `seat_allocations`.
