#!/usr/bin/env bash
# Smoke-test a running HealthForge instance end-to-end over MCP.
#   scripts/verify-mcp.sh [base-url]   (default http://localhost:8091)
#
# P2: exercises the full coach loop — initialize (with the instructions
# block), tools/list (v1 surface), log_weight → get_weight_trend, local
# search, quick log_food → get_day_status, the plan lifecycle (push → one
# active enforced → history), get_weekly_summary (with the completeness
# gate refusing an under-logged week), complete.
#
# P5/P9/P19: MEALFORGE_URL unset → 38 base tools; set → 40 with both bridge tools
# (never a partial surface, never photos). When the bridge tools are present both are exercised:
# import (recipe id 1 — success or an honest no-such-recipe), and the
# logging refusal for an unmapped recipe.
#
# P6: the base surface gains log_water + log_fast, and both are exercised
# live — water's honest double-log, the fast's idempotent start, the open
# fast in get_day_status, and the honest double-end error.
#
# P15: preview both kinds of replacement and check the predicted archive and
# next id; refuse an unconfirmed completion before completing each active plan.
#
# NOTE: this script WRITES (log_weight, log_food, log_water, log_fast,
# push_nutrition_plan, complete_nutrition_plan). Point it at a cold-boot or
# scratch instance, not at a database you care about.
set -euo pipefail

BASE="${1:-http://localhost:8091}"
MCP="$BASE/mcp"
HDRS=(-H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -H 'mcp-protocol-version: 2025-06-18')

REQ=0

json_of() { tr -d '\r' | grep '^data:' | head -1 | sed 's/^data: //'; }

rpc() {
  REQ=$((REQ + 1))
  curl -sf -X POST "$MCP" "${HDRS[@]}" \
    -d "{\"jsonrpc\":\"2.0\",\"id\":$REQ,\"method\":\"$1\",\"params\":$2}" | json_of
}

# calltool NAME ARGS -> the tool result's text payload (JSON pretty-printed),
# failing the script when the tool call answers isError
calltool() {
  local envelope payload
  envelope=$(rpc tools/call "{\"name\":\"$1\",\"arguments\":$2}")
  payload=$(python3 - "$envelope" <<'PYEOF' || { echo "FAIL: tool $1 errored — $payload"; exit 1; }
import json, sys
env = json.loads(sys.argv[1])
res = env.get("result", {})
content = res.get("content", [])
if res.get("isError") or not content or content[0].get("type") != "text":
    print(content[0].get("text", "no text result") if content else "no result")
    sys.exit(1)
print(content[0]["text"])
PYEOF
  )
  echo "$payload"
}

# payload_value PAYLOAD PYEXPR -> one value from a tool payload (`d` is the
# parsed payload, as in assert_json)
payload_value() {
  python3 - "$1" "$2" <<'PYEOF'
import json, sys
print(eval(sys.argv[2], {}, {"d": json.loads(sys.argv[1])}))
PYEOF
}

# assert_json PYEXPR against a JSON payload. `d` is the JSON-RPC RESULT
# (unwrapped from the envelope); when python3 is unavailable the tier degrades
# to a grep presence check.
assert_json() {
  local payload="$1" expr="$2" what="$3"
  if command -v python3 >/dev/null 2>&1; then
    if ! RESULT=$(python3 - "$payload" "$expr" <<'PYEOF' 2>&1
import json, sys
envelope = json.loads(sys.argv[1])
data = envelope.get("result", envelope)
try:
    ok = eval(sys.argv[2], {}, {"d": data})
except Exception as err:
    print(f"eval error: {err}")
    sys.exit(1)
sys.exit(0 if ok else 1)
PYEOF
); then
      echo "FAIL: $what"
      echo "  expr: $expr"
      echo "  $RESULT"
      exit 1
    fi
  else
    # degraded tier: only structural presence
    echo "$payload" | grep -q '"' || { echo "FAIL: $what (no payload)"; exit 1; }
  fi
  echo "    ok: $what"
}

TODAY=$(date +%F)

echo "==> initialize"
INIT=$(rpc initialize '{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"verify-mcp","version":"0.0.0"}}')
assert_json "$INIT" "d['serverInfo']['name'] == 'healthforge'" "server is healthforge"
assert_json "$INIT" "isinstance(d.get('instructions'), str) and 0 < len(d['instructions']) < 2000" \
  "coach instructions block present and under 2,000 chars"

echo "==> tools/list — the v1 surface (+ the config-gated P5 bridge)"
TOOLS=$(rpc tools/list '{}')
for tool in get_app_info push_nutrition_plan get_active_nutrition_plan get_nutrition_plans \
  complete_nutrition_plan push_workout_plan get_active_workout_plan get_last_exercise \
  complete_workout_plan log_workout get_comparable_sets get_workout_session \
  list_exercises get_exercise set_if_then_plan coach_note \
  get_weekly_summary get_day_status get_next_best_action \
  get_weight_trend log_weight search_foods get_food lookup_barcode create_custom_food \
  create_food update_food list_foods set_food_favorite get_food_portions log_food get_diary_day delete_diary_entry log_water log_fast \
  get_band_ladder; do
  assert_json "$TOOLS" "any(t['name'] == '$tool' for t in d['tools'])" "tool $tool listed"
done
# the P4 fence holds on every surface: no photo tool, ever
# the P5 fence: exactly 38 base tools, or exactly 40 with BOTH bridge tools —
# never a partial bridge, never photo vocabulary. (P9 added lookup_barcode;
# per-set capture added log_workout + get_comparable_sets; rebuild-workouts W10
# added get_workout_session (the bulk log + reads now run on the session
# tables); t_a90b41c1 added
# list_exercises; add-workout-recall-reads added get_last_exercise; t_9692af91
# added get_exercise, set_if_then_plan and coach_note; add-band-ladder-progression
# added get_band_ladder. single-level
# comprehensions only: eval's locals don't reach nested generator scopes.)
assert_json "$TOOLS" "not any('photo' in t['name'] or 'photo' in t.get('description','').lower() for t in d['tools'])" \
  "the photo fence holds: zero photo tools"
assert_json "$TOOLS" "(len(d['tools']) == 38 and not any('mealforge' in t['name'] for t in d['tools'])) or (len(d['tools']) == 40 and 'import_mealforge_recipe' in [t['name'] for t in d['tools']] and 'log_mealforge_recipe' in [t['name'] for t in d['tools']])" \
  "the bridge fence holds: 38 tools without MEALFORGE_URL, 40 with both bridge tools, never a partial surface"
if command -v python3 >/dev/null 2>&1; then
  BRIDGE=$(echo "$TOOLS" | python3 -c 'import json,sys; d=json.load(sys.stdin)["result"]["tools"]; print("yes" if any(t["name"]=="import_mealforge_recipe" for t in d) else "no")')
else
  BRIDGE=$(echo "$TOOLS" | grep -q import_mealforge_recipe && echo yes || echo no)
fi
if [ "$BRIDGE" = "yes" ]; then
  echo "==> the bridge is configured — both bridge tools answer"
  # import recipe id 1: a mirror (any state) or mealforge's honest not-found
  # both prove the client + service are wired; unreachable DOES fail here
  IMPORT_ENV=$(rpc tools/call '{"name":"import_mealforge_recipe","arguments":{"mealforgeRecipeId":1}}')
  assert_json "$IMPORT_ENV" "'matchState' in str(d.get('content', [])) or 'no recipe 1' in str(d.get('content', []))" \
    "import answers with a mirror (or an honest no-such-recipe from mealforge)"
  LOGREFUSAL=$(rpc tools/call '{"name":"log_mealforge_recipe","arguments":{"mealType":"dinner","recipeId":999999,"grams":100}}')
  # recipe 999999 was never imported: the refusal must name importing first
  assert_json "$LOGREFUSAL" "any('no imported mealforge recipe' in c.get('text','') for c in d.get('content', []))" \
    "log_mealforge_recipe refuses an unimported recipe with the import pointer"
fi

echo "==> list_exercises — the seeded library"
EXERCISES=$(calltool list_exercises '{}')
assert_json "$EXERCISES" "d['count'] >= 51 and any(e['name'] == 'Bench Press' and e['setup'] == 'doubled' and 'chest' in e['muscleGroups'] for e in d['exercises'])" \
  "the library answers with at least 51 movements; Bench Press is doubled and chest-tagged"

echo "==> get_exercise — the how-to, the demo link and the last performance"
ZPRESS=$(calltool get_exercise '{"name":"Z Press"}')
assert_json "$ZPRESS" "d['name'] == 'Z Press' and d['setup'] == 'singled' and 'front-delts' in d['muscleGroups']" \
  "Z Press answers by name with its setup authority and fine tags"
assert_json "$ZPRESS" "isinstance(d['guide']['instructionsMd'], str) and d['guide']['instructionsMd'].startswith('1. ') and d['guide']['cuesMd'].startswith('- ')" \
  "the authored how-to is a numbered list of steps plus cues"
assert_json "$ZPRESS" "d['guide']['demoUrl'].startswith('https://') and d['guide']['demoSource'] == 'harambe_site'" \
  "the demo link is the catalogue clip, and says where it came from"
assert_json "$ZPRESS" "d['guide']['gaps'] == []" \
  "the guide is complete: no named gaps (boot applied the authored how-to)"
assert_json "$ZPRESS" "d['lastPerformance'] is None or isinstance(d['lastPerformance'], dict)" \
  "last performance is null or a real session — never a fabricated zero"
ZPRESS_REFUSAL=$(rpc tools/call '{"name":"get_exercise","arguments":{"name":"Z Press","exerciseId":1}}')
assert_json "$ZPRESS_REFUSAL" "d['isError'] is True and 'exactly one of exerciseId or name' in d['content'][0]['text']" \
  "get_exercise takes exactly one identity"

echo "==> set_if_then_plan — confirm-gated, one row per training day, reversible"
IFTHEN_REFUSAL=$(rpc tools/call '{"name":"set_if_then_plan","arguments":{"days":[{"day":"tuesday","cue":"after work","action":"Push session"}]}}')
assert_json "$IFTHEN_REFUSAL" "d['isError'] is True and 'set_if_then_plan requires confirm: true' in d['content'][0]['text']" \
  "an unconfirmed if-then write is refused with the effect"
IFTHEN=$(calltool set_if_then_plan '{"days":[{"day":"tuesday","cue":"after work","action":"Push session"},{"day":"thursday","cue":"after work","action":"Pull session"}],"confirm":true}')
assert_json "$IFTHEN" "[x['day'] for x in d['plan']['days']] == ['tuesday', 'thursday'] and d['plan']['days'][0]['action'] == 'Push session'" \
  "two training days land, Monday-first"
IFTHEN_AGAIN=$(calltool set_if_then_plan '{"days":[{"day":"tuesday","cue":"lunch break","action":"Push session"}],"confirm":true}')
assert_json "$IFTHEN_AGAIN" "d['replaced'] == [{'day': 'tuesday', 'cue': 'after work', 'action': 'Push session'}] and len(d['plan']['days']) == 2" \
  "a re-set replaces that day (one row per training day) and reports the row it replaced"
IFTHEN_CLEAR=$(calltool set_if_then_plan '{"clear":["thursday"],"confirm":true}')
assert_json "$IFTHEN_CLEAR" "d['cleared'] == [{'day': 'thursday', 'cue': 'after work', 'action': 'Pull session'}] and [x['day'] for x in d['plan']['days']] == ['tuesday']" \
  "clear removes the day and reports it — the write is reversible"
IFTHEN_EMPTY=$(rpc tools/call '{"name":"set_if_then_plan","arguments":{"confirm":true}}')
assert_json "$IFTHEN_EMPTY" "d['isError'] is True and 'needs days to write, clear to remove, or both' in d['content'][0]['text']" \
  "a call with neither half is refused"

echo "==> coach_note — append-only, confirm-gated"
NOTE_REFUSAL=$(rpc tools/call '{"name":"coach_note","arguments":{"note":"rest day"}}')
assert_json "$NOTE_REFUSAL" "d['isError'] is True and 'coach_note requires confirm: true' in d['content'][0]['text']" \
  "an unconfirmed note is refused with the effect"
NOTE=$(calltool coach_note "{\"note\":\"verify-mcp: rest day, walk only\",\"date\":\"$TODAY\",\"confirm\":true}")
assert_json "$NOTE" "d['id'] > 0 and d['date'] == '$TODAY' and d['author'] == 'coach' and d['workoutLogId'] is None" \
  "a free-standing note lands on the named day"
NOTE_UNKNOWN=$(rpc tools/call '{"name":"coach_note","arguments":{"workoutLogId":999999,"note":"x","confirm":true}}')
assert_json "$NOTE_UNKNOWN" "d['isError'] is True and 'no workout log 999999' in d['content'][0]['text']" \
  "a note about a session that does not exist is refused"

echo "==> get_app_info"
INFO=$(calltool get_app_info '{}')
assert_json "$INFO" "d['name'] == 'healthforge' and d['appUrl'].startswith('http')" "app info + url"

echo "==> log_weight (idempotent upsert for today)"
W=$(calltool log_weight "{\"kg\":79.9}")
assert_json "$W" "d['kg'] == 79.9" "weigh-in stored (79.9 kg)"

echo "==> get_weight_trend"
TREND=$(calltool get_weight_trend '{"days":90}')
assert_json "$TREND" "d['latest']['kg'] == 79.9" "trend series sees the weigh-in"

echo "==> search_foods (live: false — zero network)"
SEARCH=$(calltool search_foods '{"query":"oat","live":false}')
assert_json "$SEARCH" "isinstance(d['local'], list) and 'live' not in d" "local search answers offline-safe"

echo "==> lookup_barcode (P9) — one product, cache → FatSecret GTIN-13 → OFF"
LOOKUP=$(calltool lookup_barcode '{"barcode":"051500255162"}')
assert_json "$LOOKUP" "'found' in d and ('food' in d or 'note' in d)" \
  "barcode answers with a product or an honest note"
# the chain is the owner's order: FatSecret is asked first, OFF only after it
assert_json "$LOOKUP" "[a['source'] for a in d.get('attempts', [])] in (['fatsecret', 'off'], ['fatsecret'], ['off'], [])" \
  "rungs are tried in chain order (fatsecret first, off only as the backup)"
if command -v python3 >/dev/null 2>&1; then
  FOUND=$(echo "$LOOKUP" | python3 -c 'import json,sys; print("yes" if json.load(sys.stdin).get("found") is True else "no")')
else
  FOUND=$(echo "$LOOKUP" | grep -q '"found": true' && echo yes || echo no)
fi
if [ "$FOUND" = "yes" ]; then
  assert_json "$LOOKUP" "d['food']['id'] > 0 and d['food']['source'] in ('fatsecret','off') and isinstance(d['food']['per100g'], dict)" \
    "a real product with per-100 g values and its source"
  assert_json "$LOOKUP" "isinstance(d['food']['portions'], list) and d['food']['provenance'] in ('lab','label')" \
    "portions and provenance ride along (the get_food shape)"
  LOOKUP_ID=$(echo "$LOOKUP" | python3 -c 'import json,sys; print(json.load(sys.stdin)["food"]["id"])')
  AGAIN=$(calltool lookup_barcode '{"barcode":"051500255162"}')
  assert_json "$AGAIN" "d['via'] == 'cache' and d['food']['id'] == $LOOKUP_ID" \
    "the second scan is the local cache hop — zero network"
else
  assert_json "$LOOKUP" "'custom food' in (d.get('note') or '') and isinstance(d.get('attempts'), list)" \
    "a miss offers a custom food and names every rung it tried"
fi

echo "==> the food library writes: create_food → list_foods → update_food → favorites → portions"
# every URL here is example.invalid: stored verbatim, never fetched
CREATED=$(calltool create_food '{"name":"Mtn Dew Baja Blast, 20 oz bottle","brand":"Taco Bell","per100g":{"kcal":44,"carbsG":12,"sodiumMg":19},"portions":[{"name":"20 oz bottle","grams":567}],"micros":{"caffeine":{"name":"Caffeine","unit":"mg","value":72}},"provenance":"label","sourceUrl":"https://example.invalid/baja-nutrition","clientRef":"verify:baja-blast-20oz"}')
assert_json "$CREATED" "d['created'] is True and d['id'] > 0 and d['provenance'] == 'label' and d['sourceUrl'] == 'https://example.invalid/baja-nutrition'" \
  "a cited custom food is created (label tier + vendor URL)"
FOOD_ID=$(echo "$CREATED" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
RETRY=$(calltool create_food '{"name":"Mtn Dew Baja Blast, 20 oz bottle","brand":"Taco Bell","per100g":{"kcal":44,"carbsG":12,"sodiumMg":25},"portions":[{"name":"20 oz bottle","grams":567}],"micros":{"caffeine":{"name":"Caffeine","unit":"mg","value":74}},"provenance":"label","sourceUrl":"https://example.invalid/baja-nutrition","clientRef":"verify:baja-blast-20oz"}')
assert_json "$RETRY" "d['created'] is False and d['id'] == $FOOD_ID and d['per100g']['sodiumMg'] == 25" \
  "the same clientRef retry updates one row and returns the same foodId"
ALIAS=$(calltool create_custom_food '{"name":"verify alias custom","per100g":{"kcal":50,"carbsG":5},"provenance":"user"}')
assert_json "$ALIAS" "d['created'] is True and d['name'] == 'verify alias custom' and d['provenance'] == 'user'" \
  "create_custom_food is the documented create_food alias on the same service"
DETAIL=$(calltool get_food "{\"id\":$FOOD_ID}")
assert_json "$DETAIL" "d['sourceUrl'] == 'https://example.invalid/baja-nutrition' and d['provenance'] == 'label' and d['micros']['caffeine']['value'] == 74" \
  "get_food returns the citation, the tier and the retried micro vector"
QUERY=$(calltool list_foods '{"view":"query","query":"baja"}')
assert_json "$QUERY" "d['view'] == 'query' and any(f['id'] == $FOOD_ID for f in d['foods'])" \
  "list_foods query finds the new food off the local index"
MISSING_QUERY=$(rpc tools/call '{"name":"list_foods","arguments":{"view":"query"}}')
assert_json "$MISSING_QUERY" "d['isError'] is True and 'requires a query' in d['content'][0]['text']" \
  "view query without a query is an honest error, not an empty list"
UPDATED=$(calltool update_food "{\"id\":$FOOD_ID,\"name\":\"Mtn Dew Baja Blast, 20 oz\",\"per100g\":{\"kcal\":44,\"carbsG\":12,\"sodiumMg\":25}}")
assert_json "$UPDATED" "d['name'] == 'Mtn Dew Baja Blast, 20 oz' and d['sourceRef'] == 'verify:baja-blast-20oz' and d['provenance'] == 'label' and d['sourceUrl'] == 'https://example.invalid/baja-nutrition'" \
  "update_food keeps the clientRef and the stored citation"
IMMUTABLE=$(rpc tools/call "{\"name\":\"update_food\",\"arguments\":{\"id\":$FOOD_ID,\"name\":\"nope\",\"per100g\":{\"kcal\":1},\"clientRef\":\"verify:other\"}}")
assert_json "$IMMUTABLE" "d['isError'] is True and 'immutable' in d['content'][0]['text']" \
  "a differing clientRef is refused as immutable"
PORTIONS=$(calltool get_food_portions "{\"foodId\":$FOOD_ID}")
assert_json "$PORTIONS" "d['cached'] is True and d['portions'] == [{'name':'20 oz bottle','grams':567}]" \
  "get_food_portions answers the stored portion with no network hop"
FAV=$(calltool set_food_favorite "{\"id\":$FOOD_ID,\"favorite\":true}")
assert_json "$FAV" "d['isFavorite'] is True" "the food is starred"
FAV_LIST=$(calltool list_foods '{"view":"favorite"}')
assert_json "$FAV_LIST" "any(f['id'] == $FOOD_ID for f in d['foods'])" \
  "list_foods favorite returns the starred food"
LOGGED_LIB=$(calltool log_food "{\"mealType\":\"dinner\",\"foodId\":$FOOD_ID,\"portionName\":\"20 oz bottle\"}")
assert_json "$LOGGED_LIB" "d['foodId'] == $FOOD_ID and d['quantityKind'] == 'portion'" \
  "the logged entry is food-backed (portion), not an anonymous quick add"

echo "==> log_food (quick entry) → get_day_status"
QUICK=$(calltool log_food "{\"mealType\":\"breakfast\",\"name\":\"verify ramen\",\"kcal\":500}")
assert_json "$QUICK" "d['kcal'] == 500" "quick entry logged (500 kcal)"
STATUS=$(calltool get_day_status '{}')
assert_json "$STATUS" "d['totals']['kcal'] >= 500 and isinstance(d['codes'], list)" \
  "day status totals include the quick entry + nudge codes"

echo "==> get_diary_day → delete_diary_entry — read the rows, undo one"
DELME=$(calltool log_food "{\"mealType\":\"snack\",\"name\":\"verify delete me\",\"kcal\":111}")
assert_json "$DELME" "d['kcal'] == 111" "a throwaway snack is logged for the delete"
if command -v python3 >/dev/null 2>&1; then
  DELME_ID=$(echo "$DELME" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
else
  DELME_ID=0
fi
DAY1=$(calltool get_diary_day "{\"date\":\"$TODAY\"}")
if command -v python3 >/dev/null 2>&1; then
  DAY1_COUNT=$(echo "$DAY1" | python3 -c 'import json,sys; print(json.load(sys.stdin)["entryCount"])')
else
  DAY1_COUNT=0
fi
assert_json "$DAY1" "d['date'] == '$TODAY' and any(e['id'] == $DELME_ID and e['mealType'] == 'snack' and e['kcal'] == 111 for e in d['entries'])" \
  "get_diary_day returns the day's rows with their ids, meals and macros"
assert_json "$DAY1" "d['entryCount'] == len(d['entries']) and abs(d['totals']['kcal'] - sum(e['kcal'] for e in d['entries'])) < 1" \
  "the day's count and totals agree with the rows it returns"
NO_CONFIRM=$(rpc tools/call "{\"name\":\"delete_diary_entry\",\"arguments\":{\"date\":\"$TODAY\",\"ids\":[$DELME_ID]}}")
assert_json "$NO_CONFIRM" "d['isError'] is True and 'confirm: true' in d['content'][0]['text']" \
  "an unconfirmed delete is refused, naming the effect"
WRONG_DAY=$(rpc tools/call "{\"name\":\"delete_diary_entry\",\"arguments\":{\"date\":\"1999-01-01\",\"ids\":[$DELME_ID],\"confirm\":true}}")
assert_json "$WRONG_DAY" "d['isError'] is True and 'nothing deleted' in d['content'][0]['text']" \
  "an id that lives on another date deletes nothing"
DELETED=$(calltool delete_diary_entry "{\"date\":\"$TODAY\",\"ids\":[$DELME_ID],\"confirm\":true}")
assert_json "$DELETED" "d['deletedCount'] == 1 and d['deleted'][0]['id'] == $DELME_ID and 'tombstone' in d['note']" \
  "the confirmed delete removes exactly that row and reports its tombstone"
DAY2=$(calltool get_diary_day "{\"date\":\"$TODAY\"}")
assert_json "$DAY2" "not any(e['id'] == $DELME_ID for e in d['entries']) and d['entryCount'] == $DAY1_COUNT - 1" \
  "the row is gone from the day and the count drops by one"

echo "==> log_water — 500 ml, then an honest double-log (P6)"
WATER=$(calltool log_water '{"ml":500}')
assert_json "$WATER" "d['ml'] == 500" "water logged (500 ml)"
WATER_ID=$(echo "$WATER" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
WATER2=$(calltool log_water '{"ml":500}')
assert_json "$WATER2" "d['id'] != $WATER_ID" "a repeat adds another glass (NOT retry-safe)"
STATUS_W=$(calltool get_day_status '{}')
assert_json "$STATUS_W" "d['water']['ml'] == 1000 and d['water']['goalMl'] > 0" \
  "day status carries today's water against the goal"

echo "==> log_fast — idempotent start, open in day status, end, honest double-end (P6)"
FAST=$(calltool log_fast '{"action":"start","protocol":"16-8"}')
assert_json "$FAST" "d['fast']['protocol'] == '16-8' and d['fast']['endedAtMs'] is None" \
  "fast started (16:8)"
FAST2=$(calltool log_fast '{"action":"start","protocol":"36h"}')
assert_json "$FAST2" "d['alreadyOpen'] is True" "a repeat start returns the running fast unchanged"
STATUS_F=$(calltool get_day_status '{}')
assert_json "$STATUS_F" "d['fast'] is not None and d['fast']['protocol'] == '16-8' and d['fast']['elapsedMin'] >= 0" \
  "the open fast is visible in get_day_status"
FAST_END=$(calltool log_fast '{"action":"end"}')
assert_json "$FAST_END" "d['endedAtMs'] is not None and d['durationMin'] >= 0" \
  "fast ended with a duration"
FAST_DOUBLE=$(rpc tools/call "{\"name\":\"log_fast\",\"arguments\":{\"action\":\"end\"}}")
assert_json "$FAST_DOUBLE" "any('no open fast' in c.get('text','') for c in d.get('content', []))" \
  "a double-end errors honestly instead of inventing a fast"
STATUS_AF=$(calltool get_day_status '{}')
assert_json "$STATUS_AF" "d['fast'] is None" "no open fast remains"

echo "==> get_next_best_action"
NBA=$(calltool get_next_best_action '{}')
assert_json "$NBA" "d['nextAction'] in ('log_first_meals','push_first_plan','weekly_review')" \
  "onboarding step reported"

echo "==> push_nutrition_plan → exactly one active enforced"
PUSH_A=$(calltool push_nutrition_plan "{\"name\":\"verify cut\",\"weekStart\":\"$TODAY\",\"targets\":{\"kcal\":2400,\"proteinG\":150,\"carbsG\":200,\"fatG\":70},\"rateGoalKgPerWeek\":-0.5,\"rationale\":\"verify-mcp smoke plan\"}")
assert_json "$PUSH_A" "d['plan']['status'] == 'active' and d['archivedPlanId'] is None" \
  "first plan active, nothing archived"
if command -v python3 >/dev/null 2>&1; then
  ID_A=$(echo "$PUSH_A" | python3 -c 'import json,sys; print(json.load(sys.stdin)["plan"]["id"])')
else
  ID_A=0
fi

ACTIVE=$(calltool get_active_nutrition_plan '{}')
assert_json "$ACTIVE" "d['plan']['targets']['kcal'] == 2400 and len(d['adherence']) == 7" \
  "active plan + plan-week adherence"

NUTRITION_ARGS="{\"name\":\"verify maintain\",\"weekStart\":\"$TODAY\",\"targets\":{\"kcal\":2500,\"proteinG\":160,\"carbsG\":210,\"fatG\":75},\"rationale\":\"verify-mcp second push\"}"
NUTRITION_DRY=$(calltool push_nutrition_plan "${NUTRITION_ARGS%\}},\"dry_run\":true}")
assert_json "$NUTRITION_DRY" "d['wouldArchive']['planId'] == $ID_A and d['nextSequence'] == $ID_A + 1 and len(d['incomingSummary']['days']) == 7" \
  "nutrition preview names the archived plan, next id, and seven days"
assert_json "$(calltool get_active_nutrition_plan '{}')" "d['plan']['id'] == $ID_A" \
  "nutrition preview leaves the original plan active"
PUSH_B=$(calltool push_nutrition_plan "$NUTRITION_ARGS")
assert_json "$PUSH_B" "d['archivedPlanId'] == $ID_A and d['plan']['id'] == $ID_A + 1" \
  "second push matches the preview (one active)"

HISTORY=$(calltool get_nutrition_plans '{}')
assert_json "$HISTORY" "len(d['plans']) == 2 and sum(1 for p in d['plans'] if p['status'] == 'active') == 1" \
  "history keeps both, exactly one active"

echo "==> push_workout_plan → the workout block rides the same rails"
WORKOUT_A=$(calltool push_workout_plan "{\"name\":\"verify block A\",\"startDate\":\"$TODAY\",\"weeks\":[{\"label\":\"W1\",\"sessions\":[{\"title\":\"Push day\",\"dayOffset\":0,\"exercises\":[{\"name\":\"Barbell Bench Press\",\"exerciseId\":1,\"sets\":4,\"repTarget\":\"8-10\",\"rpeTarget\":8,\"notes\":\"add 2.5 kg when all sets hit 10\"},{\"name\":\"Overhead Press\",\"sets\":3,\"repTarget\":\"8-10\",\"loadScheme\":\"RIR 2\"}]},{\"title\":\"Leg day\",\"dayOffset\":4,\"exercises\":[{\"name\":\"Barbell Back Squat\",\"sets\":4,\"repTarget\":\"8-10\",\"rpeTarget\":8}]}]},{\"sessions\":[{\"title\":\"Pull day\",\"dayOffset\":2,\"exercises\":[{\"name\":\"Conventional Deadlift\",\"sets\":3,\"repTarget\":\"5\",\"rpeTarget\":7}]}]}],\"rationale\":\"verify-mcp workout block\"}")
assert_json "$WORKOUT_A" "d['plan']['status'] == 'active' and d['archivedPlanId'] is None" \
  "first workout block active, nothing archived"
if command -v python3 >/dev/null 2>&1; then
  WID_A=$(echo "$WORKOUT_A" | python3 -c 'import json,sys; print(json.load(sys.stdin)["plan"]["id"])')
else
  WID_A=0
fi

WORKOUT_ACTIVE=$(calltool get_active_workout_plan '{}')
assert_json "$WORKOUT_ACTIVE" "d['plan']['name'] == 'verify block A' and len(d['sessions']) == 2 and d['sessions'][0]['date'] == '$TODAY'" \
  "active block answers with this week's dated sessions (today included)"

WORKOUT_ARGS="{\"name\":\"verify block B\",\"startDate\":\"$TODAY\",\"weeks\":[{\"sessions\":[{\"title\":\"Full body\",\"dayOffset\":0,\"exercises\":[{\"name\":\"Barbell Back Squat\",\"exerciseId\":2,\"sets\":5,\"repTarget\":\"5\",\"rpeTarget\":8}]}]}],\"rationale\":\"verify-mcp second block\"}"
WORKOUT_DRY=$(calltool push_workout_plan "${WORKOUT_ARGS%\}},\"dry_run\":true}")
assert_json "$WORKOUT_DRY" "d['wouldArchive']['planId'] == $WID_A and d['nextSequence'] == $WID_A + 1 and d['incomingSummary']['sessions'][0]['date'] == '$TODAY'" \
  "workout preview names the archived block, next id, and session date"
assert_json "$(calltool get_active_workout_plan '{}')" "d['plan']['id'] == $WID_A" \
  "workout preview leaves the original block active"
WORKOUT_B=$(calltool push_workout_plan "$WORKOUT_ARGS")
assert_json "$WORKOUT_B" "d['archivedPlanId'] == $WID_A and d['plan']['id'] == $WID_A + 1" \
  "second workout push matches the preview (one active)"

echo "==> log_workout → get_workout_session → get_last_exercise → get_comparable_sets (the session tables)"
LOG_BODY="\"date\":\"$TODAY\",\"planId\":$((WID_A + 1)),\"weekIndex\":0,\"sessionIndex\":0,\"sessionTitle\":\"Full body\",\"durationMin\":42,\"exercises\":[{\"exerciseId\":2,\"name\":\"Barbell Back Squat\",\"sets\":[{\"setIndex\":0,\"reps\":5,\"kg\":100},{\"setIndex\":1,\"reps\":5,\"kg\":100},{\"setIndex\":2,\"reps\":4,\"kg\":100}]}]"
LOG_DRY=$(calltool log_workout "{$LOG_BODY,\"dry_run\":true}")
assert_json "$LOG_DRY" "d['dryRun'] is True and d['wouldReplace'] is None and len(d['wouldWrite']['exercises'][0]['sets']) == 3" \
  "the log preview maps all three sets and names no session to correct"
assert_json "$LOG_DRY" "d['refused'] is None and d['needsConfirm'] is False" \
  "the preview says a real write would be allowed"
LOG_DRY_REF=$(payload_value "$LOG_DRY" "d['ref']")
LOG_DRY_READ=$(rpc tools/call "{\"name\":\"get_workout_session\",\"arguments\":{\"ref\":\"$LOG_DRY_REF\"}}")
assert_json "$LOG_DRY_READ" "d.get('isError') is not True and 'null' in d['content'][0]['text']" \
  "dry_run wrote nothing: the ref it would have used holds no session"
LOG_W=$(calltool log_workout "{$LOG_BODY}")
assert_json "$LOG_W" "d['created'] is True and d['alreadyWritten'] is False and d['wrote']['sets'] == 3 and d['wrote']['bands'] == 0" \
  "the first write to an empty slot stores every set once"
assert_json "$LOG_W" "d['session']['status'] == 'complete' and d['session']['exercises'][0]['sets'][2]['reps'] == 4 and d['session']['durationMin'] == 42" \
  "the stored session is closed, keeps its fourth-rep set, and records the measured duration"
SESSION_REF=$(payload_value "$LOG_W" "d['sessionRef']")
LOG_AGAIN=$(calltool log_workout "{$LOG_BODY}")
assert_json "$LOG_AGAIN" "d['alreadyWritten'] is True and d['wrote']['sets'] == 0 and d['created'] is False" \
  "a repeat of the same call writes nothing — the ref is the identity"
LOG_OCCUPIED=$(rpc tools/call "{\"name\":\"log_workout\",\"arguments\":{$LOG_BODY,\"sessionRef\":\"mcp:verify:other\"}}")
assert_json "$LOG_OCCUPIED" "d['isError'] is True and 'is held by session' in d['content'][0]['text']" \
  "another session on the plan slot is refused by name, never replaced"
SESSION=$(calltool get_workout_session "{\"ref\":\"$SESSION_REF\"}")
assert_json "$SESSION" "d['ref'] == '$SESSION_REF' and d['status'] == 'complete' and len(d['exercises'][0]['sets']) == 3" \
  "get_workout_session reads the stored session back in the new shape"
assert_json "$SESSION" "d['exercises'][0]['sets'][0]['setup'] == {'doubled': False, 'orientation': None, 'spacers': None, 'platformId': None, 'ropeLoops': None} and d['exercises'][0]['sets'][0]['attachments'] == []" \
  "the set's rig is one setup object and an empty attachment list"
LAST=$(calltool get_last_exercise '{"name":"Barbell Back Squat"}')
assert_json "$LAST" "d['date'] == '$TODAY' and d['kg'] == 100 and d['reps'] in (4, 5) and d['setPosition'] is not None and d['sessionRef'] == '$SESSION_REF'" \
  "get_last_exercise recalls today's squat set from the session tables"
CMP=$(calltool get_comparable_sets '{"exerciseId":2,"setIndex":1}')
assert_json "$CMP" "len(d['matches']) >= 1 and any(m['reps'] == 5 and m['setPosition'] == 1 and m['date'] == '$TODAY' for m in d['matches'])" \
  "get_comparable_sets finds the exact rig at that set position"
CMP_EXCLUDED=$(calltool get_comparable_sets "{\"exerciseId\":2,\"setIndex\":1,\"excludeSessionRef\":\"$SESSION_REF\"}")
assert_json "$CMP_EXCLUDED" "d['matches'] == [] and d['none'] is not None and '$SESSION_REF' in d['none']['message']" \
  "excluding today's own session leaves no match, and the answer says the only set is the one excluded"

echo "==> get_weekly_summary counts the session just logged (the session tables, not the archive)"
# card t_3b88d2d8: workout_logs stopped taking writes in W10, so a summary that
# still counted it would report this session as "0 of 1 done"
SUMMARY_W=$(calltool get_weekly_summary '{}')
assert_json "$SUMMARY_W" "d['workouts']['sessionsPlanned'] == 1 and d['workouts']['sessionsDone'] == 1 and d['workouts']['completionPct'] == 100" \
  "the summary counts a session logged through log_workout as done (1 of 1, 100%)"
assert_json "$SUMMARY_W" "d['workouts']['setsDone'] == 3 and d['workouts']['tonnageKg'] == 1400" \
  "the week's logged sets total 1400 kg (5+5+4 at 100 kg) — mass only"
assert_json "$SUMMARY_W" "d['workouts']['bandWorkJ'] is None and '3 sets logged' in d['workouts']['note']" \
  "no band work is invented for a mass-only week, and the note names the sets"
EX_W=$(calltool get_exercise '{"name":"Barbell Back Squat"}')
assert_json "$EX_W" "d['lastPerformance']['sessionRef'] == '$SESSION_REF' and d['lastPerformance']['logId'] is None and d['lastPerformance']['date'] == '$TODAY' and len(d['lastPerformance']['sets']) == 3" \
  "get_exercise's last performance is the same session tree row (logId null: no archive row)"

echo "==> get_band_ladder reads the rung from the session tree (t_61eb090d)"
# `workout_logs` stopped taking writes in W10, so a rung read only from it would
# stay stale forever. The stack below is written by `log_workout` (the session
# tables); the archive on a cold DB is empty, so a rung here can only come from
# the tree. Equipment ids: migration 0012 seeds Orange=1, Yellow=2, White=3.
BAND_BODY="\"date\":\"$TODAY\",\"sessionRef\":\"mcp:verify:bands\",\"sessionTitle\":\"Band day\",\"exercises\":[{\"name\":\"Band row\",\"sets\":[{\"setIndex\":0,\"reps\":12,\"romMm\":300,\"setup\":{\"doubled\":false,\"orientation\":\"longways\",\"spacers\":1},\"bands\":[{\"equipmentId\":3},{\"equipmentId\":2}]}]}]"
assert_json "$(calltool get_band_ladder '{}')" "d['current'] is None" \
  "no band set logged yet: the ladder has no current rung — null, never a guess"
BAND_LOG=$(calltool log_workout "{$BAND_BODY}")
assert_json "$BAND_LOG" "d['created'] is True and d['wrote']['bands'] == 2 and len(d['session']['exercises'][0]['sets'][0]['bands']) == 2 and d['session']['exercises'][0]['sets'][0]['bandSummary'].endswith('single')" \
  "log_workout stored the stack on the session tables and echoes the rig in words"
LADDER=$(calltool get_band_ladder '{}')
assert_json "$LADDER" "d['current'] is not None and d['current']['label'] == 'White + Yellow'" \
  "the current rung is the stack log_workout just wrote (the archive is empty)"
assert_json "$LADDER" "d['next']['label'] == 'White + Yellow + Orange' and d['previous']['label'] == 'White + Orange'" \
  "the rung's neighbours are named from the published ladder"
assert_json "$LADDER" "len([s for s in d['steps'] if s['current']]) == 1" \
  "exactly one rung reads current"

WORKOUT_REFUSAL=$(rpc tools/call '{"name":"complete_workout_plan","arguments":{"confirm":false}}')
assert_json "$WORKOUT_REFUSAL" "d['isError'] is True and 'archives the active plan (history preserved)' in d['content'][0]['text']" \
  "unconfirmed workout completion refused with the effect"
assert_json "$(calltool get_active_workout_plan '{}')" "d['plan']['id'] == $WID_A + 1" \
  "refusal leaves the workout block active"
WORKOUT_DONE=$(calltool complete_workout_plan '{"confirm":true}')
assert_json "$WORKOUT_DONE" "d['status'] == 'completed'" "workout block completed"
WORKOUT_AFTER=$(calltool get_active_workout_plan '{}')
assert_json "$WORKOUT_AFTER" "d['plan'] is None" "no active workout plan remains"

echo "==> get_weekly_summary — under-logged week refuses to invent a number"
SUMMARY=$(calltool get_weekly_summary '{}')
assert_json "$SUMMARY" "len(d['adherence']) == 7" "7 adherence rows"
assert_json "$SUMMARY" "d['suggested']['reason'] == 'insufficient_data' and d['suggested']['targets'] is None" \
  "completeness gate: insufficient data, no suggestion"
assert_json "$SUMMARY" "'workouts' in d and d['workouts']['note'] == 'no active workout plan'" \
  "the workouts block reports itself (no active block)"
assert_json "$SUMMARY" "'water' in d and len(d['water']['days']) == 7 and 'fasting' in d and isinstance(d['fasting']['fasts'], list)" \
  "the P6 roll-ups ride the summary (water days + fasting block)"

echo "==> complete_nutrition_plan"
NUTRITION_REFUSAL=$(rpc tools/call '{"name":"complete_nutrition_plan","arguments":{}}')
assert_json "$NUTRITION_REFUSAL" "d['isError'] is True and 'archives the active plan (history preserved)' in d['content'][0]['text']" \
  "unconfirmed nutrition completion refused with the effect"
assert_json "$(calltool get_active_nutrition_plan '{}')" "d['plan']['id'] == $ID_A + 1" \
  "refusal leaves the nutrition plan active"
COMPLETED=$(calltool complete_nutrition_plan '{"confirm":true}')
assert_json "$COMPLETED" "d['status'] == 'completed'" "active plan completed"
AFTER=$(calltool get_active_nutrition_plan '{}')
assert_json "$AFTER" "d['plan'] is None" "no active plan remains"

echo
echo "All checks passed against $BASE"