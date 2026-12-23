#!/bin/sh
# restore.sh <backup.dump.age> <private-key-file> <database address of a superuser>
# Restores into an EMPTY database, all or nothing. Afterwards run the `prepare` service: it gives the logins their rights again.
set -eu
set -o pipefail
[ $# -eq 3 ] || { echo "Usage: restore.sh <backup.dump.age> <private-key-file> <database address>"; exit 2; }

tables=$(psql "$3" -XAtc "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p','v','m') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'")
[ "$tables" = 0 ] || { echo "The target database is not empty ($tables tables). Nothing was changed."; exit 1; }

age -d -i "$2" "$1" | pg_restore --exit-on-error --single-transaction --no-owner --no-privileges --dbname="$3"
echo "Restored. Companies: $(psql "$3" -XAtc 'SELECT count(*) FROM public.tenants')."
