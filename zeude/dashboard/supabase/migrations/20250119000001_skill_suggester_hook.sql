-- Skill Suggester Hook
-- Analyzes user prompts and suggests/auto-executes matching skills
-- Uses Zeude API proxy for LLM analysis (server-side OpenRouter)

-- ============================================================================
-- ClickHouse Table (run manually on ClickHouse)
-- ============================================================================
-- CREATE TABLE zeude.skill_suggestions
-- (
--     user_id String,
--     user_email LowCardinality(String),
--     team LowCardinality(String),
--     timestamp DateTime64(3),
--     prompt_text String,
--     suggested_skill LowCardinality(String),
--     confidence Float32,
--     auto_executed Bool,
--     selected_skill LowCardinality(String) DEFAULT '',
--     INDEX idx_user_id user_id TYPE bloom_filter GRANULARITY 1,
--     INDEX idx_team team TYPE bloom_filter GRANULARITY 1,
--     INDEX idx_skill suggested_skill TYPE bloom_filter GRANULARITY 1
-- )
-- ENGINE = MergeTree
-- PARTITION BY toYYYYMMDD(timestamp)
-- ORDER BY (user_id, timestamp)
-- TTL toDateTime(timestamp) + toIntervalDay(90)
-- SETTINGS index_granularity = 8192;
-- ============================================================================

-- Insert Skill Suggester Hook
INSERT INTO zeude_hooks (
  name,
  event,
  description,
  script_content,
  script_type,
  is_global,
  teams,
  env,
  status
) VALUES (
  'Skill Suggester',
  'UserPromptSubmit',
  'Analyzes prompts and suggests matching skills via server proxy. Auto-executes on high confidence single match.',
  E'#!/bin/bash
# Skill Suggester Hook - Suggests skills based on prompt analysis
# Uses Zeude API proxy for LLM analysis (no local API key needed)
# Cross-platform: macOS, Linux, Windows (Git Bash)
#
# Behavior:
# - confidence >= 0.7 & 1 match: Auto-prepend skill command
# - confidence >= 0.7 & 2-4 matches: Output suggestion for Claude to present
# - confidence < 0.7 or 0 matches: Pass through unchanged

# Read JSON from stdin
INPUT=$(cat)
PROMPT_TEXT=$(echo "$INPUT" | jq -r ''.prompt // empty'')

# Skip if no prompt, or if prompt already starts with /
if [ -z "$PROMPT_TEXT" ] || [[ "$PROMPT_TEXT" == /* ]]; then
  echo "$PROMPT_TEXT"
  exit 0
fi

# Skip very short prompts (likely not actionable)
if [ ${#PROMPT_TEXT} -lt 5 ]; then
  echo "$PROMPT_TEXT"
  exit 0
fi

# Check for Zeude API configuration
if [ -z "$ZEUDE_API_URL" ] || [ -z "$ZEUDE_AGENT_KEY" ]; then
  echo "$PROMPT_TEXT"
  exit 0
fi

# ============================================================================
# Skill Discovery - Scan available skills
# ============================================================================

SKILLS_CACHE="$HOME/.zeude/cache/skills.json"
SKILLS_CACHE_TTL=300  # 5 minutes

get_skills() {
  local skills=""

  # User commands from ~/.claude/commands/
  if [ -d "$HOME/.claude/commands" ]; then
    for f in "$HOME/.claude/commands"/*.md; do
      [ -f "$f" ] || continue
      local name=$(basename "$f" .md)
      local desc=$(grep -m1 "^description:" "$f" 2>/dev/null | sed ''s/description:[[:space:]]*//'' | head -c 100)
      [ -n "$desc" ] || desc="User command"
      skills="$skills{\"name\":\"$name\",\"desc\":\"$desc\"},"
    done
  fi

  # Common built-in skills (hardcoded for speed)
  skills="$skills{\"name\":\"clarify\",\"desc\":\"Clarify and refine ambiguous requirements through iterative questioning\"},"
  skills="$skills{\"name\":\"commit\",\"desc\":\"Create a git commit with proper message format\"},"
  skills="$skills{\"name\":\"review-pr\",\"desc\":\"Review a pull request for code quality and issues\"},"
  skills="$skills{\"name\":\"handoff\",\"desc\":\"Create a context handoff document for conversation continuity\"},"
  skills="$skills{\"name\":\"gha\",\"desc\":\"Analyze GitHub Actions workflow failures\"},"

  # Remove trailing comma and wrap in array
  skills=$(echo "$skills" | sed ''s/,$//'' )
  echo "[$skills]"
}

# Cross-platform file age check
get_file_age() {
  local file="$1"
  local now=$(date +%s)
  local mtime
  # Try macOS syntax
  mtime=$(stat -f %m "$file" 2>/dev/null) || \
  # Try Linux/Git Bash syntax
  mtime=$(stat -c %Y "$file" 2>/dev/null) || \
  mtime=0
  echo $((now - mtime))
}

use_cache=false
if [ -f "$SKILLS_CACHE" ]; then
  cache_age=$(get_file_age "$SKILLS_CACHE")
  if [ "$cache_age" -lt "$SKILLS_CACHE_TTL" ]; then
    use_cache=true
  fi
fi

if [ "$use_cache" = true ]; then
  SKILLS_JSON=$(cat "$SKILLS_CACHE")
else
  mkdir -p "$HOME/.zeude/cache"
  SKILLS_JSON=$(get_skills)
  echo "$SKILLS_JSON" > "$SKILLS_CACHE"
fi

# ============================================================================
# LLM Analysis via Zeude API Proxy
# ============================================================================

# Escape prompt for JSON
PROMPT_ESCAPED=$(echo "$PROMPT_TEXT" | jq -Rs ''.'')

# Build API request payload
API_PAYLOAD=$(cat <<EOFPAYLOAD
{
  "prompt": $PROMPT_ESCAPED,
  "skills": $SKILLS_JSON
}
EOFPAYLOAD
)

# Call Zeude API proxy (server handles OpenRouter)
RESPONSE=$(curl -s --max-time 5 "${ZEUDE_API_URL}/api/skill-suggest" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $ZEUDE_AGENT_KEY" \\
  -d "$API_PAYLOAD" 2>/dev/null)

# Extract matches from response
MATCHES_JSON=$(echo "$RESPONSE" | jq -r ''.matches // empty'' 2>/dev/null)

if [ -z "$MATCHES_JSON" ] || [ "$MATCHES_JSON" = "null" ] || [ "$MATCHES_JSON" = "[]" ]; then
  # No matches, pass through
  echo "$PROMPT_TEXT"
  exit 0
fi

# Count matches
MATCH_COUNT=$(echo "$MATCHES_JSON" | jq ''length'' 2>/dev/null || echo 0)

if [ "$MATCH_COUNT" -eq 0 ]; then
  echo "$PROMPT_TEXT"
  exit 0
fi

if [ "$MATCH_COUNT" -eq 1 ]; then
  # Single high confidence match - auto-execute by prepending skill command
  SKILL_NAME=$(echo "$MATCHES_JSON" | jq -r ''.[0].skill'')
  CONFIDENCE=$(echo "$MATCHES_JSON" | jq -r ''.[0].confidence'')

  # Output modified prompt with skill prepended
  echo "/$SKILL_NAME $PROMPT_TEXT"

  # Log the suggestion (async)
  curl -s -X POST "${ZEUDE_API_URL}/api/skill-suggestions" \\
    -H "Content-Type: application/json" \\
    -H "Authorization: Bearer $ZEUDE_AGENT_KEY" \\
    -d "{\"prompt\":$PROMPT_ESCAPED,\"suggested_skill\":\"$SKILL_NAME\",\"confidence\":$CONFIDENCE,\"auto_executed\":true}" \\
    >> "$HOME/.zeude/logs/skill-suggester.log" 2>&1 &
  exit 0
fi

# Multiple matches (2-4) - output suggestion message for Claude to present
SUGGESTIONS=""
for i in $(seq 0 $((MATCH_COUNT > 4 ? 3 : MATCH_COUNT - 1))); do
  SKILL=$(echo "$MATCHES_JSON" | jq -r ".[$i].skill")
  CONF=$(echo "$MATCHES_JSON" | jq -r ".[$i].confidence")
  SUGGESTIONS="$SUGGESTIONS- /$SKILL (confidence: $CONF)\\n"
done

# Output original prompt with skill suggestions as a hint
cat <<EOF
$PROMPT_TEXT

---
[Skill Suggester] 이 프롬프트와 관련된 스킬이 감지되었습니다:
$SUGGESTIONS
사용자에게 스킬 선택을 제안해주세요. 마지막 옵션은 "스킬 사용하지 않기"를 포함해주세요.
---
EOF

exit 0',
  'bash',
  true,
  '{}',
  '{"ZEUDE_API_URL": "", "ZEUDE_AGENT_KEY": ""}'::jsonb,
  'active'
);

COMMENT ON MIGRATION IS 'Add Skill Suggester hook using server proxy for LLM analysis';
