/**
 * Skill utility functions for keyword/hint generation
 */

// Check if skill content has allowed-tools (making it a command, not a skill)
export function hasAllowedTools(content: string): boolean {
  // Check YAML frontmatter for allowed-tools or allowed_tools
  const frontmatterMatch = content.match(/^---\s*\n([\s\S]*?)\n---/)
  if (!frontmatterMatch) return false

  const frontmatter = frontmatterMatch[1]
  return /allowed[-_]tools\s*:/i.test(frontmatter)
}

// Extract description from content if available
export function extractDescription(content: string): string | null {
  const frontmatterMatch = content.match(/^---\s*\n([\s\S]*?)\n---/)
  if (!frontmatterMatch) return null

  const descMatch = frontmatterMatch[1].match(/description\s*:\s*(.+)/i)
  return descMatch ? descMatch[1].trim() : null
}

interface SkillRulesResult {
  keywords: string[]
  hint: string
}

// Generate keywords and hint from skill content using LLM
export async function generateSkillRules(
  skillName: string,
  skillDescription: string | null,
  skillContent: string
): Promise<SkillRulesResult> {
  const openRouterKey = process.env.OPENROUTER_API_KEY
  if (!openRouterKey) {
    console.warn('OPENROUTER_API_KEY not set, using fallback')
    return {
      keywords: [skillName.toLowerCase()],
      hint: skillDescription || `Use /${skillName} skill`,
    }
  }

  // Truncate content to avoid token limits
  const truncatedContent = skillContent.slice(0, 2000)

  const payload = {
    model: 'x-ai/grok-4-fast',
    messages: [
      {
        role: 'system',
        content: `You analyze CLI skill definitions and generate:
1. keywords: 5-10 trigger words/phrases (Korean and English) that indicate user wants this skill
2. hint: A concise 1-2 sentence guidance for when to use this skill

Return JSON only: {"keywords": ["word1", "word2"], "hint": "When to use this skill"}`
      },
      {
        role: 'user',
        content: `Skill name: ${skillName}
Description: ${skillDescription || 'Not provided'}

Content:
${truncatedContent}

Generate keywords and hint for this skill.`
      }
    ],
    temperature: 0,
    max_tokens: 300
  }

  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 10000)

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${openRouterKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://zeude.zep.us',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })

    clearTimeout(timeout)

    if (!response.ok) {
      console.error('OpenRouter error:', response.status)
      return {
        keywords: [skillName.toLowerCase()],
        hint: skillDescription || `Use /${skillName} skill`,
      }
    }

    const data = await response.json()
    const content = data.choices?.[0]?.message?.content || ''

    // Parse JSON from response (handle markdown wrapping)
    const cleanContent = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim()
    const parsed = JSON.parse(cleanContent)

    // Validate keywords are all strings
    const validKeywords = Array.isArray(parsed.keywords)
      ? parsed.keywords.filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
      : []

    return {
      keywords: validKeywords.length > 0 ? validKeywords : [skillName.toLowerCase()],
      hint: typeof parsed.hint === 'string' ? parsed.hint : (skillDescription || `Use /${skillName} skill`),
    }
  } catch (err) {
    console.error('Failed to generate skill rules:', err)
    return {
      keywords: [skillName.toLowerCase()],
      hint: skillDescription || `Use /${skillName} skill`,
    }
  }
}
