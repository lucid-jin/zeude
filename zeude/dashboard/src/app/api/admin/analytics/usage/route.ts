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

// Model pricing per 1M tokens (in dollars)
const MODEL_PRICING: Record<string, { input: number; output: number; cacheRead: number }> = {
  'claude-opus-4-20250514': { input: 15, output: 75, cacheRead: 1.5 },
  'claude-sonnet-4-20250514': { input: 3, output: 15, cacheRead: 0.3 },
  'claude-3-5-sonnet-20241022': { input: 3, output: 15, cacheRead: 0.3 },
  'claude-3-5-haiku-20241022': { input: 0.8, output: 4, cacheRead: 0.08 },
  // Default fallback (Sonnet pricing)
  'default': { input: 3, output: 15, cacheRead: 0.3 },
}

function getModelPricing(modelId: string) {
  // Match model by prefix
  for (const [key, pricing] of Object.entries(MODEL_PRICING)) {
    if (key !== 'default' && modelId.includes(key.replace(/-\d+$/, ''))) {
      return pricing
    }
  }
  // Check exact match
  if (MODEL_PRICING[modelId]) return MODEL_PRICING[modelId]
  // Fallback based on model name patterns
  if (modelId.includes('opus')) return MODEL_PRICING['claude-opus-4-20250514']
  if (modelId.includes('haiku')) return MODEL_PRICING['claude-3-5-haiku-20241022']
  return MODEL_PRICING['default']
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
      const [summaryResult, trendResult, userResult] = await Promise.all([
        // Summary query - grouped by model for accurate pricing
        clickhouse.query({
          query: `
            SELECT
              model_id,
              sum(input_tokens) as input_tokens,
              sum(output_tokens) as output_tokens,
              sum(cache_read_tokens) as cache_read_tokens,
              sum(request_count) as request_count
            FROM token_usage_hourly
            WHERE hour >= now() - INTERVAL ${days} DAY
            GROUP BY model_id
          `,
          format: 'JSONEachRow',
        }),

        // Trend query - grouped by date and model
        clickhouse.query({
          query: `
            SELECT
              formatDateTime(toDate(hour), '%Y-%m-%d') as date,
              model_id,
              sum(input_tokens) as input_tokens,
              sum(output_tokens) as output_tokens,
              sum(cache_read_tokens) as cache_read_tokens
            FROM token_usage_hourly
            WHERE hour >= now() - INTERVAL ${days} DAY
            GROUP BY date, model_id
            ORDER BY date
          `,
          format: 'JSONEachRow',
        }),

        // User breakdown query - grouped by user and model
        clickhouse.query({
          query: `
            SELECT
              user_email,
              user_id,
              model_id,
              sum(input_tokens) as input_tokens,
              sum(output_tokens) as output_tokens,
              sum(cache_read_tokens) as cache_read_tokens,
              sum(request_count) as request_count
            FROM token_usage_hourly
            WHERE hour >= now() - INTERVAL ${days} DAY
            GROUP BY user_email, user_id, model_id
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
        model_id: string
        input_tokens: string
        output_tokens: string
        cache_read_tokens: string
        request_count: string
      }[]
      const trendData = trendDataRaw as {
        date: string
        model_id: string
        input_tokens: string
        output_tokens: string
        cache_read_tokens: string
      }[]
      const userData = userDataRaw as {
        user_email: string
        user_id: string
        model_id: string
        input_tokens: string
        output_tokens: string
        cache_read_tokens: string
        request_count: string
      }[]

      // Helper to calculate cost for a row with model-specific pricing
      function calculateCost(modelId: string, input: number, output: number, cacheRead: number): number {
        const pricing = getModelPricing(modelId || '')
        const nonCached = Math.max(0, input - cacheRead)
        // Price per 1M tokens, so divide by 1,000,000
        const cost = (cacheRead * pricing.cacheRead + nonCached * pricing.input + output * pricing.output) / 1_000_000
        return cost
      }

      // Process summary - aggregate across all models
      let totalInput = 0
      let totalOutput = 0
      let totalCacheRead = 0
      let totalRequests = 0
      let totalCost = 0

      for (const row of summaryData) {
        const input = parseInt(row.input_tokens) || 0
        const output = parseInt(row.output_tokens) || 0
        const cacheRead = parseInt(row.cache_read_tokens) || 0
        const requests = parseInt(row.request_count) || 0

        totalInput += input
        totalOutput += output
        totalCacheRead += cacheRead
        totalRequests += requests
        totalCost += calculateCost(row.model_id, input, output, cacheRead)
      }

      // Process trend - aggregate by date across models
      const trendByDate = new Map<string, { input: number; output: number; cost: number }>()
      for (const row of trendData) {
        const input = parseInt(row.input_tokens) || 0
        const output = parseInt(row.output_tokens) || 0
        const cacheRead = parseInt(row.cache_read_tokens) || 0
        const cost = calculateCost(row.model_id, input, output, cacheRead)

        const existing = trendByDate.get(row.date) || { input: 0, output: 0, cost: 0 }
        trendByDate.set(row.date, {
          input: existing.input + input,
          output: existing.output + output,
          cost: existing.cost + cost,
        })
      }

      const trend: TrendPoint[] = Array.from(trendByDate.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, data]) => ({
          date,
          inputTokens: data.input,
          outputTokens: data.output,
          cost: Math.round(data.cost * 100) / 100,
        }))

      // Process users - aggregate by user across models
      const userMap = new Map<string, {
        email: string
        id: string
        input: number
        output: number
        cacheRead: number
        requests: number
        cost: number
      }>()

      for (const row of userData) {
        const key = row.user_id || row.user_email
        const input = parseInt(row.input_tokens) || 0
        const output = parseInt(row.output_tokens) || 0
        const cacheRead = parseInt(row.cache_read_tokens) || 0
        const requests = parseInt(row.request_count) || 0
        const cost = calculateCost(row.model_id, input, output, cacheRead)

        const existing = userMap.get(key) || {
          email: row.user_email,
          id: row.user_id,
          input: 0,
          output: 0,
          cacheRead: 0,
          requests: 0,
          cost: 0,
        }
        userMap.set(key, {
          email: row.user_email || existing.email,
          id: row.user_id || existing.id,
          input: existing.input + input,
          output: existing.output + output,
          cacheRead: existing.cacheRead + cacheRead,
          requests: existing.requests + requests,
          cost: existing.cost + cost,
        })
      }

      const byUser: UserUsage[] = Array.from(userMap.entries())
        .map(([key, data]) => {
          const cacheRate = data.input > 0 ? data.cacheRead / data.input : 0
          return {
            userId: data.id || data.email,
            userName: data.email || data.id || 'Unknown',
            team: '',
            inputTokens: data.input,
            outputTokens: data.output,
            cost: Math.round(data.cost * 100) / 100,
            cacheHitRate: Math.round(cacheRate * 100) / 100,
            requestCount: data.requests,
          }
        })
        .sort((a, b) => b.inputTokens - a.inputTokens)

      // Calculate cache hit rate
      const cacheHitRate = totalInput > 0 ? totalCacheRead / totalInput : 0

      const response: UsageResponse = {
        summary: {
          totalInputTokens: totalInput,
          totalOutputTokens: totalOutput,
          totalCost: Math.round(totalCost * 100) / 100,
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
