import { getSession } from '@/lib/session'
import { getClickHouseClient } from '@/lib/clickhouse'
import { createServerClient } from '@/lib/supabase'

interface UserEfficiency {
  userId: string
  userName: string
  cacheHitRate: number
  avgInputPerRequest: number
  contextGrowthRate: number
  retryDensity: number
  efficiencyScore: number
  tips: string[]
}

interface EfficiencyResponse {
  byUser: UserEfficiency[]
}

// Efficiency thresholds
const THRESHOLDS = {
  cacheHitRate: { good: 0.85, warning: 0.60 },
  avgInputPerRequest: { good: 20000, warning: 50000 },
  contextGrowthRate: { good: 2, warning: 5 },
  retryDensity: { good: 0.10, warning: 0.20 },
}

// GET: Fetch efficiency metrics
export async function GET() {
  try {
    const session = await getSession()

    if (!session) {
      return Response.json({ error: 'Not authenticated' }, { status: 401 })
    }

    if (session.user.role !== 'admin') {
      return Response.json({ error: 'Admin access required' }, { status: 403 })
    }

    // Try to query ClickHouse
    const clickhouse = getClickHouseClient()

    if (!clickhouse) {
      // ClickHouse not configured - return 501 Not Implemented
      return Response.json(
        {
          error: 'Analytics not yet configured',
          message: 'ClickHouse connection is not configured. Please set CLICKHOUSE_URL environment variable.',
          _notImplemented: true,
        },
        { status: 501 }
      )
    }

    try {
      // Query efficiency metrics from ClickHouse
      const result = await clickhouse.query({
        query: `
          SELECT
            user_id,
            sum(cache_read_tokens) / nullIf(sum(input_tokens), 0) as cache_hit_rate,
            sum(input_tokens) / nullIf(sum(request_count), 0) as avg_input_per_request,
            sum(request_count) as total_requests
          FROM token_usage_hourly
          WHERE hour >= toStartOfHour(now() - INTERVAL 7 DAY)
          GROUP BY user_id
        `,
        format: 'JSONEachRow',
      })
      const userData = (await result.json()) as {
        user_id: string
        cache_hit_rate: number | null
        avg_input_per_request: number | null
        total_requests: string
      }[]

      // Lookup emails from claude_code_logs (includes zeude.user.email for Bedrock users)
      const userIds = userData.map(row => row.user_id).filter(Boolean)
      const userIdToEmail = new Map<string, string>()
      if (userIds.length > 0) {
        const userIdList = userIds.map(id => `'${id}'`).join(',')
        const emailLookupResult = await clickhouse.query({
          query: `
            SELECT DISTINCT
              LogAttributes['user.id'] as user_id,
              LogAttributes['user.email'] as user_email,
              ResourceAttributes['zeude.user.email'] as zeude_user_email
            FROM claude_code_logs
            WHERE LogAttributes['user.id'] IN (${userIdList})
          `,
          format: 'JSONEachRow',
        })
        const emailData = await emailLookupResult.json() as { user_id: string; user_email: string; zeude_user_email: string }[]
        for (const row of emailData) {
          // Priority: user.email > zeude.user.email
          if (row.user_email && !userIdToEmail.has(row.user_id)) {
            userIdToEmail.set(row.user_id, row.user_email)
          } else if (row.zeude_user_email && !userIdToEmail.has(row.user_id)) {
            userIdToEmail.set(row.user_id, row.zeude_user_email)
          }
        }

        // Fallback to Supabase for users still without email
        const stillNeedingLookup = userIds.filter(id => !userIdToEmail.has(id))
        if (stillNeedingLookup.length > 0) {
          const supabase = createServerClient()
          const { data: users } = await supabase
            .from('zeude_users')
            .select('id, email')
            .in('id', stillNeedingLookup)

          if (users) {
            for (const user of users) {
              if (!userIdToEmail.has(user.id)) {
                userIdToEmail.set(user.id, user.email)
              }
            }
          }
        }
      }

      const byUser: UserEfficiency[] = userData.map(row => {
        const cacheHitRate = row.cache_hit_rate || 0
        const avgInputPerRequest = row.avg_input_per_request || 0
        // These would require more complex queries - using defaults for now
        const contextGrowthRate = 2.0
        const retryDensity = 0.10
        const userName = userIdToEmail.get(row.user_id) || row.user_id || 'Unknown'

        return generateUserEfficiency(
          row.user_id,
          userName,
          cacheHitRate,
          avgInputPerRequest,
          contextGrowthRate,
          retryDensity
        )
      })

      return Response.json({ byUser })
    } catch (chError) {
      console.error('ClickHouse query error:', chError)
      return Response.json(
        {
          error: 'Analytics query failed',
          message: 'Failed to query ClickHouse. Please check connection settings.',
        },
        { status: 503 }
      )
    }
  } catch (err) {
    console.error('Analytics efficiency error:', err)
    return Response.json({ error: 'Internal server error' }, { status: 500 })
  }
}

function generateUserEfficiency(
  userId: string,
  userName: string,
  cacheHitRate: number,
  avgInputPerRequest: number,
  contextGrowthRate: number,
  retryDensity: number
): UserEfficiency {
  const tips: string[] = []

  // Generate tips based on metrics
  if (cacheHitRate < THRESHOLDS.cacheHitRate.warning) {
    tips.push('Keep sessions longer to benefit from prompt caching')
  } else if (cacheHitRate < THRESHOLDS.cacheHitRate.good) {
    tips.push('Consider extending session duration for better cache hit rates')
  }

  if (avgInputPerRequest > THRESHOLDS.avgInputPerRequest.warning) {
    tips.push('Use @file to include only necessary files')
  } else if (avgInputPerRequest > THRESHOLDS.avgInputPerRequest.good) {
    tips.push('Consider reducing context size with /compact')
  }

  if (contextGrowthRate > THRESHOLDS.contextGrowthRate.warning) {
    tips.push('Use /compact regularly to manage context growth')
  } else if (contextGrowthRate > THRESHOLDS.contextGrowthRate.good) {
    tips.push('Consider starting new sessions after 10-30 requests')
  }

  if (retryDensity > THRESHOLDS.retryDensity.warning) {
    tips.push('Write clearer, more specific prompts to reduce retries')
  } else if (retryDensity > THRESHOLDS.retryDensity.good) {
    tips.push('Review prompt patterns that lead to retries')
  }

  // Calculate efficiency score (0-100)
  const cacheScore = Math.min(cacheHitRate / THRESHOLDS.cacheHitRate.good, 1) * 25
  const inputScore = Math.min(THRESHOLDS.avgInputPerRequest.good / avgInputPerRequest, 1) * 25
  const growthScore = Math.min(THRESHOLDS.contextGrowthRate.good / contextGrowthRate, 1) * 25
  const retryScore = Math.min(THRESHOLDS.retryDensity.good / Math.max(retryDensity, 0.01), 1) * 25

  const efficiencyScore = Math.round(cacheScore + inputScore + growthScore + retryScore)

  return {
    userId,
    userName,
    cacheHitRate,
    avgInputPerRequest,
    contextGrowthRate,
    retryDensity,
    efficiencyScore,
    tips,
  }
}
