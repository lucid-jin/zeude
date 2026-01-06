import { getSession } from '@/lib/session'
import { getClickHouseClient } from '@/lib/clickhouse'
import { createServerClient } from '@/lib/supabase'

interface LeaderboardUser {
  rank: number
  userName: string
  value: number
  formattedValue: string
}

interface SkillLeaderboardUser {
  rank: number
  userName: string
  skillCount: number
  topSkill: string
}

interface LeaderboardResponse {
  topTokenUsers: LeaderboardUser[]
  topEfficiencyUsers: LeaderboardUser[]
  topSkillUsers: SkillLeaderboardUser[]
  skillAdoption: {
    totalUsers: number
    skillUsers: number
    adoptionRate: number
  }
  period: string
  updatedAt: string
}

// GET: Fetch leaderboard data (accessible to all authenticated users)
export async function GET(req: Request) {
  try {
    const session = await getSession()

    if (!session) {
      return Response.json({ error: 'Not authenticated' }, { status: 401 })
    }

    const { searchParams } = new URL(req.url)
    const period = searchParams.get('period') || '7d'
    const days = period === '30d' ? 30 : period === '90d' ? 90 : 7

    const clickhouse = getClickHouseClient()

    if (!clickhouse) {
      return Response.json(
        { error: 'Analytics not configured', _notImplemented: true },
        { status: 501 }
      )
    }

    try {
      // Run all queries in parallel - using MV for better performance
      // Group by user_id for consistent identification (works for both email and Bedrock users)
      const [tokenResult, efficiencyResult, skillUsersResult, skillAdoptionResult] = await Promise.all([
        // Top 10 by total tokens used
        clickhouse.query({
          query: `
            SELECT
              user_id,
              any(user_email) as user_email,
              sum(input_tokens + output_tokens + cache_read_tokens) as total_tokens
            FROM token_usage_hourly
            WHERE hour >= now() - INTERVAL ${days} DAY
              AND user_id != ''
            GROUP BY user_id
            ORDER BY total_tokens DESC
            LIMIT 10
          `,
          format: 'JSONEachRow',
        }),

        // Top 10 by efficiency (cache hit rate) - minimum 10 requests to qualify
        clickhouse.query({
          query: `
            SELECT
              user_id,
              any(user_email) as user_email,
              sum(cache_read_tokens) as total_cache_read,
              sum(input_tokens) as total_input,
              sum(request_count) as total_requests,
              sum(cache_read_tokens) / nullIf(sum(input_tokens), 0) as cache_hit_rate
            FROM token_usage_hourly
            WHERE hour >= now() - INTERVAL ${days} DAY
              AND user_id != ''
              AND input_tokens + cache_read_tokens > 0
            GROUP BY user_id
            HAVING total_requests >= 10
            ORDER BY cache_hit_rate DESC
            LIMIT 10
          `,
          format: 'JSONEachRow',
        }),

        // Top 10 by skill usage (most skill invocations)
        clickhouse.query({
          query: `
            SELECT
              user_id,
              any(user_email) as user_email,
              count() as skill_count,
              topK(1)(invoked_name)[1] as top_skill
            FROM ai_prompts
            WHERE timestamp >= now() - INTERVAL ${days} DAY
              AND user_id != ''
              AND prompt_type IN ('skill', 'command')
              AND invoked_name != ''
            GROUP BY user_id
            ORDER BY skill_count DESC
            LIMIT 10
          `,
          format: 'JSONEachRow',
        }),

        // Skill adoption rate (how many users use skills)
        clickhouse.query({
          query: `
            SELECT
              count(DISTINCT user_id) as total_users,
              count(DISTINCT CASE WHEN prompt_type IN ('skill', 'command') THEN user_id END) as skill_users
            FROM ai_prompts
            WHERE timestamp >= now() - INTERVAL ${days} DAY
              AND user_id != ''
          `,
          format: 'JSONEachRow',
        }),
      ])

      const [tokenDataRaw, efficiencyDataRaw, skillUsersDataRaw, skillAdoptionDataRaw] = await Promise.all([
        tokenResult.json(),
        efficiencyResult.json(),
        skillUsersResult.json(),
        skillAdoptionResult.json(),
      ])

      const tokenData = tokenDataRaw as { user_id: string; user_email: string; total_tokens: string }[]
      const efficiencyData = efficiencyDataRaw as { user_id: string; user_email: string; cache_hit_rate: number; request_count: string }[]
      const skillUsersData = skillUsersDataRaw as { user_id: string; user_email: string; skill_count: string; top_skill: string }[]
      const skillAdoptionData = skillAdoptionDataRaw as { total_users: string; skill_users: string }[]

      // Collect user_ids that need email lookup (those without email in MV)
      const userIdsNeedingLookup = new Set<string>()
      for (const row of tokenData) {
        if (!row.user_email && row.user_id) {
          userIdsNeedingLookup.add(row.user_id)
        }
      }
      for (const row of efficiencyData) {
        if (!row.user_email && row.user_id) {
          userIdsNeedingLookup.add(row.user_id)
        }
      }
      for (const row of skillUsersData) {
        if (!row.user_email && row.user_id) {
          userIdsNeedingLookup.add(row.user_id)
        }
      }

      // Lookup emails from claude_code_logs for users without email in MV
      // Also lookup zeude.user.id and zeude.user.email from ResourceAttributes
      const userIdToEmail = new Map<string, string>()
      const userIdToZeudeId = new Map<string, string>()  // ClickHouse user_id -> Supabase UUID

      if (userIdsNeedingLookup.size > 0) {
        const userIdList = Array.from(userIdsNeedingLookup).map(id => `'${id}'`).join(',')
        const emailLookupResult = await clickhouse.query({
          query: `
            SELECT DISTINCT
              LogAttributes['user.id'] as user_id,
              LogAttributes['user.email'] as user_email,
              ResourceAttributes['zeude.user.id'] as zeude_user_id,
              ResourceAttributes['zeude.user.email'] as zeude_user_email
            FROM claude_code_logs
            WHERE LogAttributes['user.id'] IN (${userIdList})
          `,
          format: 'JSONEachRow',
        })
        const emailData = await emailLookupResult.json() as { user_id: string; user_email: string; zeude_user_id: string; zeude_user_email: string }[]
        for (const row of emailData) {
          // Priority: user.email > zeude.user.email
          if (row.user_email && !userIdToEmail.has(row.user_id)) {
            userIdToEmail.set(row.user_id, row.user_email)
          } else if (row.zeude_user_email && !userIdToEmail.has(row.user_id)) {
            userIdToEmail.set(row.user_id, row.zeude_user_email)
          }
          if (row.zeude_user_id && !userIdToZeudeId.has(row.user_id)) {
            userIdToZeudeId.set(row.user_id, row.zeude_user_id)
          }
        }

        // For users still without email, lookup from Supabase using zeude.user.id
        const zeudeIdsNeedingLookup = new Set<string>()
        for (const userId of userIdsNeedingLookup) {
          if (!userIdToEmail.has(userId) && userIdToZeudeId.has(userId)) {
            zeudeIdsNeedingLookup.add(userIdToZeudeId.get(userId)!)
          }
        }

        if (zeudeIdsNeedingLookup.size > 0) {
          const supabase = createServerClient()
          const { data: users } = await supabase
            .from('zeude_users')
            .select('id, email')
            .in('id', Array.from(zeudeIdsNeedingLookup))

          if (users) {
            const zeudeIdToEmail = new Map<string, string>()
            for (const user of users) {
              zeudeIdToEmail.set(user.id, user.email)
            }
            // Map back to ClickHouse user_id
            for (const [userId, zeudeId] of userIdToZeudeId) {
              if (!userIdToEmail.has(userId) && zeudeIdToEmail.has(zeudeId)) {
                userIdToEmail.set(userId, zeudeIdToEmail.get(zeudeId)!)
              }
            }
          }
        }
      }

      // Helper to get display name: prefer ClickHouse email, fallback to Supabase email, then user_id
      const getDisplayName = (userId: string, chEmail: string): string => {
        if (chEmail) return chEmail
        return userIdToEmail.get(userId) || userId || 'Unknown'
      }

      // Format token leaderboard
      const topTokenUsers: LeaderboardUser[] = tokenData.map((row, index) => {
        const tokens = parseInt(row.total_tokens) || 0
        return {
          rank: index + 1,
          userName: getDisplayName(row.user_id, row.user_email),
          value: tokens,
          formattedValue: formatTokens(tokens),
        }
      })

      // Format efficiency leaderboard
      const topEfficiencyUsers: LeaderboardUser[] = efficiencyData.map((row, index) => {
        const rate = row.cache_hit_rate || 0
        return {
          rank: index + 1,
          userName: getDisplayName(row.user_id, row.user_email),
          value: rate,
          formattedValue: `${Math.round(rate * 100)}%`,
        }
      })

      // Format skill users leaderboard
      const topSkillUsers: SkillLeaderboardUser[] = skillUsersData.map((row, index) => ({
        rank: index + 1,
        userName: getDisplayName(row.user_id, row.user_email),
        skillCount: parseInt(row.skill_count) || 0,
        topSkill: row.top_skill || '',
      }))

      // Calculate skill adoption
      const adoptionRow = skillAdoptionData[0] || { total_users: '0', skill_users: '0' }
      const totalUsers = parseInt(adoptionRow.total_users) || 0
      const skillUsers = parseInt(adoptionRow.skill_users) || 0
      const skillAdoption = {
        totalUsers,
        skillUsers,
        adoptionRate: totalUsers > 0 ? Math.round((skillUsers / totalUsers) * 100) : 0,
      }

      const response: LeaderboardResponse = {
        topTokenUsers,
        topEfficiencyUsers,
        topSkillUsers,
        skillAdoption,
        period,
        updatedAt: new Date().toISOString(),
      }

      return Response.json(response)
    } catch (chError) {
      console.error('ClickHouse query error:', chError)
      return Response.json({ error: 'Query failed' }, { status: 503 })
    }
  } catch (err) {
    console.error('Leaderboard error:', err)
    return Response.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// Format token count
function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000_000) return `${(tokens / 1_000_000_000).toFixed(1)}B`
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`
  return tokens.toString()
}
