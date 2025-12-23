import { getSession } from '@/lib/session'
import { getClickHouseClient } from '@/lib/clickhouse'

interface UsageSummary {
  totalInputTokens: number
  totalOutputTokens: number
  totalCost: number
  cacheHitRate: number
  totalRequests: number
}

interface UserUsage {
  userId: string
  userName: string
  team: string
  inputTokens: number
  outputTokens: number
  cost: number
  cacheHitRate: number
  requestCount: number
}

interface TrendPoint {
  date: string
  inputTokens: number
  outputTokens: number
  cost: number
}

interface UsageResponse {
  summary: UsageSummary
  byUser: UserUsage[]
  trend: TrendPoint[]
}

// GET: Fetch token usage analytics
export async function GET(req: Request) {
  try {
    const session = await getSession()

    if (!session) {
      return Response.json({ error: 'Not authenticated' }, { status: 401 })
    }

    if (session.user.role !== 'admin') {
      return Response.json({ error: 'Admin access required' }, { status: 403 })
    }

    const { searchParams } = new URL(req.url)
    const period = searchParams.get('period') || '7d'

    // Calculate date range
    const days = period === '30d' ? 30 : period === '90d' ? 90 : 7
    const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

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
      // Run all queries in parallel for better performance
      // Summary and Trend use MV (pre-aggregated), User breakdown uses raw logs (needs email)
      const [summaryResult, trendResult, userResult] = await Promise.all([
        // Summary query - from MV
        clickhouse.query({
          query: `
            SELECT
              sum(input_tokens) as total_input,
              sum(output_tokens) as total_output,
              sum(cache_read_tokens) as total_cache_read,
              sum(request_count) as total_requests
            FROM token_usage_hourly
            WHERE hour >= now() - INTERVAL ${days} DAY
          `,
          format: 'JSONEachRow',
        }),

        // Trend query - from MV
        clickhouse.query({
          query: `
            SELECT
              formatDateTime(toDate(hour), '%Y-%m-%d') as date,
              sum(input_tokens) as input_tokens,
              sum(output_tokens) as output_tokens,
              sum(cache_read_tokens) as cache_read_tokens
            FROM token_usage_hourly
            WHERE hour >= now() - INTERVAL ${days} DAY
            GROUP BY date
            ORDER BY date
          `,
          format: 'JSONEachRow',
        }),

        // User breakdown query - from MV
        clickhouse.query({
          query: `
            SELECT
              user_email,
              user_id,
              sum(input_tokens) as input_tokens,
              sum(output_tokens) as output_tokens,
              sum(cache_read_tokens) as cache_read_tokens,
              sum(request_count) as request_count
            FROM token_usage_hourly
            WHERE hour >= now() - INTERVAL ${days} DAY
            GROUP BY user_email, user_id
            ORDER BY input_tokens DESC
          `,
          format: 'JSONEachRow',
        }),
      ])

      // Parse results in parallel
      const [summaryDataRaw, trendDataRaw, userDataRaw] = await Promise.all([
        summaryResult.json(),
        trendResult.json(),
        userResult.json(),
      ])

      const summaryData = summaryDataRaw as {
        total_input: string
        total_output: string
        total_cache_read: string
        total_requests: string
      }[]
      const trendData = trendDataRaw as {
        date: string
        input_tokens: string
        output_tokens: string
        cache_read_tokens: string
      }[]
      const userData = userDataRaw as {
        user_email: string
        user_id: string
        input_tokens: string
        output_tokens: string
        cache_read_tokens: string
        request_count: string
      }[]

      // Process summary
      const summary = summaryData[0] || { total_input: '0', total_output: '0', total_cache_read: '0', total_requests: '0' }
      const totalInput = parseInt(summary.total_input) || 0
      const totalOutput = parseInt(summary.total_output) || 0
      const totalCacheRead = parseInt(summary.total_cache_read) || 0
      const totalRequests = parseInt(summary.total_requests) || 0

      // Process trend
      const trend: TrendPoint[] = trendData.map(row => {
        const input = parseInt(row.input_tokens) || 0
        const output = parseInt(row.output_tokens) || 0
        const cacheRead = parseInt(row.cache_read_tokens) || 0
        const nonCached = Math.max(0, input - cacheRead)
        const cost = ((cacheRead * 0.0003) + (nonCached * 0.003) + (output * 0.015)) / 1000
        return {
          date: row.date,
          inputTokens: input,
          outputTokens: output,
          cost: Math.round(cost * 100) / 100,
        }
      })

      // Process users
      const byUser: UserUsage[] = userData.map(row => {
        const inputTokens = parseInt(row.input_tokens) || 0
        const outputTokens = parseInt(row.output_tokens) || 0
        const cacheReadTokens = parseInt(row.cache_read_tokens) || 0
        const requestCount = parseInt(row.request_count) || 0

        // Cache rate: cache_read / input (input already includes cache_read)
        const userCacheRate = inputTokens > 0 ? cacheReadTokens / inputTokens : 0

        // Cost with cache discount
        const nonCached = Math.max(0, inputTokens - cacheReadTokens)
        const userCost = ((cacheReadTokens * 0.0003) + (nonCached * 0.003) + (outputTokens * 0.015)) / 1000

        return {
          userId: row.user_id || row.user_email,
          userName: row.user_email || row.user_id || 'Unknown',
          team: '',
          inputTokens,
          outputTokens,
          cost: Math.round(userCost * 100) / 100,
          cacheHitRate: Math.round(userCacheRate * 100) / 100,
          requestCount,
        }
      })

      // Calculate totals
      // Note: input_tokens from Claude API already INCLUDES cache_read_tokens
      // So cache_hit_rate = cache_read / input (not cache_read / (input + cache_read))
      const cacheHitRate = totalInput > 0 ? totalCacheRead / totalInput : 0

      // Cost calculation with cache discount
      // Cache reads: $0.30/1M, Regular input: $3/1M, Output: $15/1M
      const nonCachedInput = Math.max(0, totalInput - totalCacheRead)
      const cacheReadCost = (totalCacheRead * 0.0003) / 1000
      const inputCost = (nonCachedInput * 0.003) / 1000
      const outputCost = (totalOutput * 0.015) / 1000
      const estimatedCost = cacheReadCost + inputCost + outputCost

      const response: UsageResponse = {
        summary: {
          totalInputTokens: totalInput,
          totalOutputTokens: totalOutput,
          totalCost: Math.round(estimatedCost * 100) / 100,
          cacheHitRate: Math.round(cacheHitRate * 100) / 100,
          totalRequests,
        },
        byUser,
        trend,
      }

      return Response.json(response)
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
    console.error('Analytics usage error:', err)
    return Response.json({ error: 'Internal server error' }, { status: 500 })
  }
}
