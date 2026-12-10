#!/usr/bin/env bash
# End-to-end checks against a running API: privacy, versioning, deletion.
# Usage: API=http://localhost:4000 bash scripts/smoke.sh
set -euo pipefail
API=${API:-http://localhost:4000}
TMP=$(mktemp -d)
A="$TMP/a.txt"; B="$TMP/b.txt"
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; exit 1; }
j() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);console.log(eval('o'+process.argv[1]))})" "$1"; }

suffix=$RANDOM$RANDOM
curl -s -c "$A" -H 'content-type: application/json' -d "{\"email\":\"a$suffix@test.dev\",\"password\":\"password123\"}" "$API/api/auth/signup" >/dev/null
curl -s -c "$B" -H 'content-type: application/json' -d "{\"email\":\"b$suffix@test.dev\",\"password\":\"password123\"}" "$API/api/auth/signup" >/dev/null

wait_ready() { # cookie docId version
  for _ in $(seq 1 90); do
    st=$(curl -s -b "$1" "$API/api/documents/$2" | j ".document.latest.status")
    v=$(curl -s -b "$1" "$API/api/documents/$2" | j ".document.currentVersion")
    [ "$st" = "ready" ] && [ "$v" = "$3" ] && return 0
    [ "$st" = "failed" ] && fail "ingestion failed"
    sleep 1
  done
  fail "timed out waiting for ingestion"
}

doc=$(curl -s -b "$A" -F "file=@fixtures/Leave_Policy.pdf" "$API/api/documents" | j ".document.id")
wait_ready "$A" "$doc" 1 && pass "upload + ingest v1"

# The DB is the source of truth for what is retrievable.
psqlq() { docker compose exec -T db psql -U docchat -d docchat -tAc "$1"; }
v1chunks=$(psqlq "select count(*) from chunks where document_id='$doc'")
[ "$v1chunks" -gt 0 ] && pass "v1 has $v1chunks chunks"
v1table=$(psqlq "select count(*) from chunks where document_id='$doc' and kind='table' and content like '%Annual leave | 18 |%'")
[ "$v1table" -ge 1 ] && pass "leave table stored as a table chunk"
chunk=$(psqlq "select id from chunks where document_id='$doc' limit 1")

# Privacy: user B sees nothing of A's.
[ "$(curl -s -b "$B" "$API/api/documents" | j ".documents.length")" = "0" ] && pass "B's document list is empty"
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$B" "$API/api/documents/$doc"); [ "$code" = "404" ] && pass "B gets 404 on A's document"
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$B" "$API/api/documents/chunks/$chunk"); [ "$code" = "404" ] && pass "B gets 404 on A's chunk"
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$B" -X DELETE "$API/api/documents/$doc"); [ "$code" = "404" ] && pass "B cannot delete A's document"
code=$(curl -s -o /dev/null -w '%{http_code}' "$API/api/documents"); [ "$code" = "401" ] && pass "anonymous request rejected"

# Versioning: same filename becomes v2 and v1 content is gone.
res=$(curl -s -b "$A" -F "file=@fixtures/v2/Leave_Policy.pdf" "$API/api/documents")
[ "$(echo "$res" | j ".document.id")" = "$doc" ] && pass "same name upload attached to same document"
wait_ready "$A" "$doc" 2 && pass "v2 ingested and current"
old=$(psqlq "select count(*) from chunks c join document_versions v on v.id=c.version_id where c.document_id='$doc' and v.version=1")
[ "$old" = "0" ] && pass "v1 chunks deleted after v2 became current"
new18=$(psqlq "select count(*) from chunks where document_id='$doc' and content like '%| 18 |%'")
[ "$new18" = "0" ] && pass "old figure (18 days) no longer retrievable"
raw=$(psqlq "select count(*) from document_versions where document_id='$doc' and raw is not null")
[ "$raw" = "0" ] && pass "raw upload bytes discarded after processing"
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$A" "$API/api/documents/chunks/$chunk"); [ "$code" = "404" ] && pass "old v1 source link now 404s"

# Deletion: everything derived from the document disappears.
curl -s -b "$A" -X DELETE "$API/api/documents/$doc" >/dev/null
left=$(psqlq "select (select count(*) from chunks where document_id='$doc') + (select count(*) from document_versions where document_id='$doc') + (select count(*) from pages p join document_versions v on v.id=p.version_id where v.document_id='$doc') + (select count(*) from documents where id='$doc')")
[ "$left" = "0" ] && pass "delete removed document, versions, pages and chunks"

# Account deletion cascades.
curl -s -b "$B" -F "file=@fixtures/Price_List.pdf" "$API/api/documents" >/dev/null
bid=$(curl -s -b "$B" "$API/api/auth/me" | j ".user.id")
curl -s -b "$B" -X DELETE "$API/api/auth/account" >/dev/null
left=$(psqlq "select (select count(*) from documents where user_id='$bid') + (select count(*) from chunks where user_id='$bid') + (select count(*) from users where id='$bid')")
[ "$left" = "0" ] && pass "account deletion removed all of B's data"
curl -s -b "$A" -X DELETE "$API/api/auth/account" >/dev/null
echo "All smoke checks passed."
