import { getSession } from '@/lib/session'
import { getClickHouseClient } from '@/lib/clickhouse'

interface LeaderboardUser {
  rank: number
  userName: string
  value: number
  formattedValue: string
}

interface LeaderboardResponse {
  topTokenUsers: LeaderboardUser[]
  topEfficiencyUsers: LeaderboardUser[]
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
      // Run both queries in parallel - using MV for better performance
      // Use COALESCE to fallback to user_id when user_email is empty (e.g., Bedrock users)
      const [tokenResult, efficiencyResult] = await Promise.all([
        // Top 10 by total tokens used
        clickhouse.query({
          query: `
            SELECT
              if(user_email != '', user_email, user_id) as user_identifier,
              sum(input_tokens + output_tokens + cache_read_tokens) as total_tokens
            FROM token_usage_hourly
            WHERE hour >= now() - INTERVAL ${days} DAY
              AND (user_email != '' OR user_id != '')
            GROUP BY user_identifier
            ORDER BY total_tokens DESC
            LIMIT 10
          `,
          format: 'JSONEachRow',
        }),

        // Top 10 by efficiency (cache hit rate) - minimum 10 requests to qualify
        clickhouse.query({
          query: `
            SELECT
              if(user_email != '', user_email, user_id) as user_identifier,
              sum(cache_read_tokens) as total_cache_read,
              sum(input_tokens) as total_input,
              sum(request_count) as total_requests,
              sum(cache_read_tokens) / (sum(input_tokens) + sum(cache_read_tokens)) as cache_hit_rate
            FROM token_usage_hourly
            WHERE hour >= now() - INTERVAL ${days} DAY
              AND (user_email != '' OR user_id != '')
              AND input_tokens + cache_read_tokens > 0
            GROUP BY user_identifier
            HAVING total_requests >= 10
            ORDER BY cache_hit_rate DESC
            LIMIT 10
          `,
          format: 'JSONEachRow',
        }),
      ])

      const [tokenDataRaw, efficiencyDataRaw] = await Promise.all([
        tokenResult.json(),
        efficiencyResult.json(),
      ])

      const tokenData = tokenDataRaw as { user_identifier: string; total_tokens: string }[]
      const efficiencyData = efficiencyDataRaw as { user_identifier: string; cache_hit_rate: number; request_count: string }[]

      // Format token leaderboard
      const topTokenUsers: LeaderboardUser[] = tokenData.map((row, index) => {
        const tokens = parseInt(row.total_tokens) || 0
        return {
          rank: index + 1,
          userName: row.user_identifier || 'Unknown',
          value: tokens,
          formattedValue: formatTokens(tokens),
        }
      })

      // Format efficiency leaderboard
      const topEfficiencyUsers: LeaderboardUser[] = efficiencyData.map((row, index) => {
        const rate = row.cache_hit_rate || 0
        return {
          rank: index + 1,
          userName: row.user_identifier || 'Unknown',
          value: rate,
          formattedValue: `${Math.round(rate * 100)}%`,
        }
      })

      const response: LeaderboardResponse = {
        topTokenUsers,
        topEfficiencyUsers,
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
