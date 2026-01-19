import { createServerClient } from '@/lib/supabase'
import { rateLimit } from '@/lib/rate-limit'
import { AGENT_KEY_PATTERN } from '@/lib/prompt-utils'

interface SkillSuggestPayload {
  prompt: string
  skills: Array<{ name: string; desc: string }>
}

interface SkillMatch {
  skill: string
  confidence: number
}

interface OpenRouterResponse {
  choices?: Array<{
    message?: {
      content?: string
    }
  }>
}

// POST: Analyze prompt and suggest matching skills via OpenRouter proxy
export async function POST(req: Request) {
  try {
    // Extract agent key from Authorization header
    const authHeader = req.headers.get('Authorization')
    const agentKey = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null

    if (!agentKey || !AGENT_KEY_PATTERN.test(agentKey)) {
      return Response.json({ error: 'Invalid agent key' }, { status: 401 })
    }

    // Rate limiting: 30 suggestions per minute per agent key (LLM calls are expensive)
    const rateLimitResult = rateLimit(`skill-suggest:${agentKey}`, { limit: 30, windowMs: 60 * 1000 })

    if (!rateLimitResult.success) {
      return Response.json(
        { error: 'Too many requests' },
        {
          status: 429,
          headers: {
            'Retry-After': String(Math.ceil((rateLimitResult.resetAt - Date.now()) / 1000)),
          },
        }
      )
    }

    // Check OpenRouter API key
    const openRouterKey = process.env.OPENROUTER_API_KEY
    if (!openRouterKey) {
      return Response.json({ error: 'OpenRouter not configured' }, { status: 503 })
    }

    // Validate user
    const supabase = createServerClient()
    const { data: user, error: userError } = await supabase
      .from('zeude_users')
      .select('id, status')
      .eq('agent_key', agentKey)
      .single()

    if (userError || !user || user.status !== 'active') {
      return Response.json({ error: 'Invalid or inactive user' }, { status: 401 })
    }

    // Parse body
    const body: SkillSuggestPayload = await req.json()

    if (!body.prompt || !body.skills || body.skills.length === 0) {
      return Response.json({ error: 'prompt and skills are required' }, { status: 400 })
    }

    // Build LLM request
    const skillsJson = JSON.stringify(body.skills)
    const llmPayload = {
      model: 'x-ai/grok-3-mini-beta',
      messages: [
        {
          role: 'system',
          content: `You analyze user prompts and match them to available CLI skills/commands. Return JSON only, no explanation.

Rules:
1. Only suggest skills that clearly match the user intent
2. Confidence 0.0-1.0 (0.7+ threshold for suggestion)
3. Max 4 matches
4. Return empty matches array if no good fit`
        },
        {
          role: 'user',
          content: `User prompt: "${body.prompt.slice(0, 500)}"

Available skills:
${skillsJson}

Return JSON: {"matches": [{"skill": "name", "confidence": 0.85}]}`
        }
      ],
      temperature: 0,
      max_tokens: 200
    }

    // Call OpenRouter API
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5000)

    try {
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${openRouterKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://zeude.zep.us',
        },
        body: JSON.stringify(llmPayload),
        signal: controller.signal,
      })

      clearTimeout(timeout)

      if (!response.ok) {
        console.error('OpenRouter error:', response.status, await response.text())
        return Response.json({ matches: [] })
      }

      const data: OpenRouterResponse = await response.json()
      const content = data.choices?.[0]?.message?.content || ''

      // Parse matches from LLM response (handle markdown-wrapped JSON)
      const cleanContent = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim()

      try {
        const parsed = JSON.parse(cleanContent)
        const matches: SkillMatch[] = parsed.matches || []

        // Filter to high confidence matches only
        const highConfMatches = matches.filter(m => m.confidence >= 0.7).slice(0, 4)

        return Response.json({ matches: highConfMatches })
      } catch {
        // JSON parse failed, return empty
        return Response.json({ matches: [] })
      }
    } catch (err) {
      clearTimeout(timeout)
      if (err instanceof Error && err.name === 'AbortError') {
        // Timeout - return empty matches (don't block user)
        return Response.json({ matches: [] })
      }
      throw err
    }
  } catch (err) {
    console.error('Skill suggest error:', err)
    return Response.json({ error: 'Internal server error' }, { status: 500 })
  }
}
