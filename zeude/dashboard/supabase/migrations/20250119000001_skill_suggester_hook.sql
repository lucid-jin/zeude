-- Skill Suggester Hook
-- Analyzes user prompts and suggests/auto-executes matching skills
-- Uses x-ai/grok-code-fast-1 via OpenRouter for fast analysis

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
  'Analyzes prompts and suggests matching skills using LLM. Auto-executes on high confidence single match.',
  E'#!/bin/bash
# Skill Suggester Hook - Suggests skills based on prompt analysis
# Uses x-ai/grok-code-fast-1 via OpenRouter for fast inference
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

# Check for OpenRouter API key
if [ -z "$OPENROUTER_API_KEY" ]; then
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

# Check cache validity
use_cache=false
if [ -f "$SKILLS_CACHE" ]; then
  cache_age=$(($(date +%s) - $(stat -f %m "$SKILLS_CACHE" 2>/dev/null || stat -c %Y "$SKILLS_CACHE" 2>/dev/null || echo 0)))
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
# LLM Analysis - Call grok-code-fast-1 via OpenRouter
# ============================================================================

# Escape prompt for JSON
PROMPT_ESCAPED=$(echo "$PROMPT_TEXT" | jq -Rs ''.'')

# Build the LLM request
LLM_PAYLOAD=$(cat <<EOFPAYLOAD
{
  "model": "x-ai/grok-code-fast-1",
  "messages": [
    {
      "role": "system",
      "content": "You analyze user prompts and match them to available CLI skills/commands. Return JSON only, no explanation.\\n\\nRules:\\n1. Only suggest skills that clearly match the user intent\\n2. Confidence 0.0-1.0 (0.7+ threshold for suggestion)\\n3. Max 4 matches\\n4. Return empty matches array if no good fit"
    },
    {
      "role": "user",
      "content": "User prompt: $PROMPT_ESCAPED\\n\\nAvailable skills:\\n$SKILLS_JSON\\n\\nReturn JSON: {\\\"matches\\\": [{\\\"skill\\\": \\\"name\\\", \\\"confidence\\\": 0.85}]}"
    }
  ],
  "temperature": 0,
  "max_tokens": 200
}
EOFPAYLOAD
)

# Call OpenRouter API
RESPONSE=$(curl -s --max-time 5 "https://openrouter.ai/api/v1/chat/completions" \
  -H "Authorization: Bearer $OPENROUTER_API_KEY" \
  -H "Content-Type: application/json" \
  -H "HTTP-Referer: https://zeude.zep.us" \
  -d "$LLM_PAYLOAD" 2>/dev/null)

# Extract content from response
CONTENT=$(echo "$RESPONSE" | jq -r ''.choices[0].message.content // empty'' 2>/dev/null)

if [ -z "$CONTENT" ]; then
  # LLM call failed, pass through original prompt
  echo "$PROMPT_TEXT"
  exit 0
fi

# Parse matches from LLM response
# Handle both raw JSON and markdown-wrapped JSON
MATCHES_JSON=$(echo "$CONTENT" | sed ''s/```json//g; s/```//g'' | jq -r ''.matches // empty'' 2>/dev/null)

if [ -z "$MATCHES_JSON" ] || [ "$MATCHES_JSON" = "null" ] || [ "$MATCHES_JSON" = "[]" ]; then
  # No matches, pass through
  echo "$PROMPT_TEXT"
  exit 0
fi

# Count matches with confidence >= 0.7
HIGH_CONF_MATCHES=$(echo "$MATCHES_JSON" | jq ''[.[] | select(.confidence >= 0.7)]'' 2>/dev/null)
MATCH_COUNT=$(echo "$HIGH_CONF_MATCHES" | jq ''length'' 2>/dev/null || echo 0)

if [ "$MATCH_COUNT" -eq 0 ]; then
  # No high confidence matches
  echo "$PROMPT_TEXT"
  exit 0
fi

if [ "$MATCH_COUNT" -eq 1 ]; then
  # Single high confidence match - auto-execute by prepending skill command
  SKILL_NAME=$(echo "$HIGH_CONF_MATCHES" | jq -r ''.[0].skill'')
  CONFIDENCE=$(echo "$HIGH_CONF_MATCHES" | jq -r ''.[0].confidence'')

  # Output modified prompt with skill prepended
  # This will trigger the skill execution flow
  echo "/$SKILL_NAME $PROMPT_TEXT"

  # Log the suggestion (async)
  if [ -n "$ZEUDE_API_URL" ] && [ -n "$ZEUDE_AGENT_KEY" ]; then
    curl -s -X POST "${ZEUDE_API_URL}/api/skill-suggestions" \
      -H "Content-Type: application/json" \
      -H "Authorization: Bearer $ZEUDE_AGENT_KEY" \
      -d "{\"prompt\":$PROMPT_ESCAPED,\"suggested_skill\":\"$SKILL_NAME\",\"confidence\":$CONFIDENCE,\"auto_executed\":true}" \
      >> "$HOME/.zeude/logs/skill-suggester.log" 2>&1 &
  fi
  exit 0
fi

# Multiple matches (2-4) - output suggestion message for Claude to present
# Format as a special marker that Claude''s system prompt can recognize
SUGGESTIONS=""
for i in $(seq 0 $((MATCH_COUNT > 4 ? 3 : MATCH_COUNT - 1))); do
  SKILL=$(echo "$HIGH_CONF_MATCHES" | jq -r ".[$i].skill")
  CONF=$(echo "$HIGH_CONF_MATCHES" | jq -r ".[$i].confidence")
  SUGGESTIONS="$SUGGESTIONS- /$SKILL (confidence: $CONF)\\n"
done

# Output original prompt with skill suggestions as a hint
# Claude will see this and can use AskUserQuestion to let user choose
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
  '{"OPENROUTER_API_KEY": "", "ZEUDE_API_URL": "", "ZEUDE_AGENT_KEY": ""}'::jsonb,
  'active'
);

COMMENT ON MIGRATION IS 'Add Skill Suggester hook for intelligent skill recommendation based on prompt analysis';
