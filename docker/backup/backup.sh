#!/bin/sh
# One backup: pg_dump, encrypted with the owner's public key while it is written, copied to the backup bucket and checked there.
# This script never deletes from the bucket: the bucket's own rules remove old copies (docs/PRODUCTION_SETUP.md).
set -eu
set -o pipefail
umask 077

step="reading the settings"
file=""
finish() {
  code=$?
  [ -z "$file" ] || rm -f "$file"
  [ "$code" -ne 0 ] || return 0
  echo "BACKUP FAILED while $step."
  [ -z "${BACKUP_PING_URL:-}" ] || curl -fsS -m 15 -o /dev/null "$BACKUP_PING_URL/fail" || true
  if [ -n "${RESEND_API_KEY:-}" ] && [ -n "${BACKUP_NOTIFY_EMAIL:-}" ] && [ -n "${EMAIL_FROM:-}" ]; then
    from=$(printf %s "$EMAIL_FROM" | sed 's/[\\"]/\\&/g')
    printf '{"from":"%s","to":["%s"],"subject":"BookOne backup failed","text":"The backup failed while %s. The last good backup is kept. See the log of bookone-backup."}' \
      "$from" "$BACKUP_NOTIFY_EMAIL" "$step" |
      curl -fsS -m 20 -o /dev/null -X POST https://api.resend.com/emails -H "Authorization: Bearer $RESEND_API_KEY" \
        -H 'Content-Type: application/json' --data-binary @- || echo "The failure email could not be sent."
  fi
}
trap finish EXIT

: "${BACKUP_DATABASE_URL:?}" "${BACKUP_AGE_RECIPIENT:?}" "${BACKUP_S3_ENDPOINT:?}" "${BACKUP_S3_BUCKET:?}" "${BACKUP_S3_ACCESS_KEY:?}" "${BACKUP_S3_SECRET_KEY:?}"
export RCLONE_CONFIG=/dev/null
export RCLONE_CONFIG_STORE_TYPE=s3 RCLONE_CONFIG_STORE_PROVIDER="${BACKUP_S3_PROVIDER:-Cloudflare}" RCLONE_CONFIG_STORE_REGION=auto \
  RCLONE_CONFIG_STORE_ENDPOINT="$BACKUP_S3_ENDPOINT" RCLONE_CONFIG_STORE_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY" \
  RCLONE_CONFIG_STORE_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET_KEY" RCLONE_CONFIG_STORE_NO_CHECK_BUCKET=true

rm -f /backup/*.partial
name="bookone-$(TZ=Asia/Colombo date +%Y-%m-%d-%H%M%S).dump.age"
file="/backup/$name.partial"

step="reading the database"
pg_dump --format=custom --compress=6 --lock-wait-timeout=60s --dbname="$BACKUP_DATABASE_URL" | age -r "$BACKUP_AGE_RECIPIENT" -o "$file"
size=$(stat -c %s "$file")
[ "$size" -gt 10000 ]

copies="daily"
[ "$(TZ=Asia/Colombo date +%u)" != 7 ] || copies="$copies weekly"
[ "$(TZ=Asia/Colombo date +%d)" != 01 ] || copies="$copies monthly"
for copy in $copies; do
  step="sending the $copy copy"
  rclone copyto --retries 3 "$file" "store:$BACKUP_S3_BUCKET/$copy/$name"
  step="checking the $copy copy"
  there=$(rclone lsf --format s "store:$BACKUP_S3_BUCKET/$copy/$name")
  [ "$there" = "$size" ]
done

if [ -n "${FILES_S3_ACCESS_KEY:-}" ] && [ -n "${FILES_S3_SECRET_KEY:-}" ]; then
  step="copying new files"
  export RCLONE_CONFIG_FILES_TYPE=s3 RCLONE_CONFIG_FILES_PROVIDER="${BACKUP_S3_PROVIDER:-Cloudflare}" RCLONE_CONFIG_FILES_REGION=auto \
    RCLONE_CONFIG_FILES_ENDPOINT="$BACKUP_S3_ENDPOINT" RCLONE_CONFIG_FILES_ACCESS_KEY_ID="$FILES_S3_ACCESS_KEY" \
    RCLONE_CONFIG_FILES_SECRET_ACCESS_KEY="$FILES_S3_SECRET_KEY" RCLONE_CONFIG_FILES_NO_CHECK_BUCKET=true
  # Copies what is new and leaves what is there: a file deleted or changed in the app stays in the backup.
  rclone copy --ignore-existing --retries 3 "files:${FILES_S3_BUCKET:?}" "store:$BACKUP_S3_BUCKET/files"
fi

date +%s > /backup/last-success
echo "Backup $name is stored ($size bytes; $copies)."
[ -z "${BACKUP_PING_URL:-}" ] || curl -fsS -m 15 -o /dev/null "$BACKUP_PING_URL" || echo "The outside monitor did not answer."
