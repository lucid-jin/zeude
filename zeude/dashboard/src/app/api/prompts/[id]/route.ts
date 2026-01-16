import { getClickHouseClient } from '@/lib/clickhouse'
import { createServerClient } from '@/lib/supabase'
import { rateLimit } from '@/lib/rate-limit'

// Agent key format: zd_ followed by 64 hex characters
const AGENT_KEY_PATTERN = /^zd_[a-f0-9]{64}$/

// Validate UUID format (RFC 4122)
function isValidUUID(uuid: string): boolean {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  return uuidRegex.test(uuid)
}

// PATCH payload for updating prompt_type and invoked_name
interface PatchPayload {
  prompt_type?: 'natural' | 'skill' | 'command' | 'agent' | 'mcp_tool'
  invoked_name?: string
}

// PATCH: Update prompt_type and invoked_name for an existing prompt
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Extract agent key from Authorization header
    const authHeader = req.headers.get('Authorization')
    const agentKey = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null

    if (!agentKey || !AGENT_KEY_PATTERN.test(agentKey)) {
      return Response.json({ error: 'Invalid agent key' }, { status: 401 })
    }

    // Get prompt_id from params (Next.js 15+ requires awaiting params)
    const { id: promptId } = await params

    // Validate prompt_id format
    if (!promptId || !isValidUUID(promptId)) {
      return Response.json({ error: 'Invalid prompt_id format' }, { status: 400 })
    }

    // Rate limiting: 60 updates per minute per agent key
    const rateLimitResult = rateLimit(`prompt:update:${agentKey}`, { limit: 60, windowMs: 60 * 1000 })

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

    // Get ClickHouse client
    const clickhouse = getClickHouseClient()
    if (!clickhouse) {
      return Response.json({ error: 'Analytics not configured' }, { status: 503 })
    }

    // Validate user - include status in select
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
    const body: PatchPayload = await req.json()

    if (!body.prompt_type && !body.invoked_name) {
      return Response.json({ error: 'Nothing to update' }, { status: 400 })
    }

    // Check if prompt exists for this user
    const existingPrompt = await clickhouse.query({
      query: `
        SELECT prompt_id FROM ai_prompts
        WHERE prompt_id = {promptId:String} AND user_id = {userId:String}
        LIMIT 1
      `,
      query_params: {
        promptId,
        userId: user.id,
      },
      format: 'JSONEachRow',
    })

    const results = await existingPrompt.json<{ prompt_id: string }[]>()
    if (!results || results.length === 0) {
      return Response.json({ error: 'Prompt not found' }, { status: 404 })
    }

    // Build UPDATE query parts
    const updates: string[] = []
    const queryParams: Record<string, string> = {
      promptId,
      userId: user.id,
    }

    if (body.prompt_type) {
      const validTypes = ['natural', 'skill', 'command', 'agent', 'mcp_tool']
      if (!validTypes.includes(body.prompt_type)) {
        return Response.json({ error: 'Invalid prompt_type' }, { status: 400 })
      }
      updates.push('prompt_type = {promptType:String}')
      queryParams.promptType = body.prompt_type
    }

    if (body.invoked_name !== undefined) {
      updates.push('invoked_name = {invokedName:String}')
      queryParams.invokedName = body.invoked_name
    }

    // Execute UPDATE using ClickHouse ALTER TABLE with proper parameterization
    await clickhouse.command({
      query: `
        ALTER TABLE ai_prompts
        UPDATE ${updates.join(', ')}
        WHERE prompt_id = {promptId:String} AND user_id = {userId:String}
      `,
      query_params: queryParams,
    })

    return Response.json({ success: true, updated: true })
  } catch (err) {
    console.error('Prompt update error:', err)
    return Response.json({ error: 'Internal server error' }, { status: 500 })
  }
}
