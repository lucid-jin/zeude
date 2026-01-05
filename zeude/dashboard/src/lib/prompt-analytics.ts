import { getClickHouseClient } from './clickhouse'
import { unstable_cache } from 'next/cache'

export interface PromptRecord {
  prompt_id: string
  session_id: string
  user_email: string
  team: string
  timestamp: string
  prompt_text: string
  prompt_length: number
  project_path: string
}

export interface PromptStats {
  total_prompts: number
  avg_length: number
  unique_sessions: number
  top_projects: { project: string; count: number }[]
}

export interface TeamTrend {
  date: string
  total_prompts: number
  unique_users: number
  avg_length: number
}

// Get recent prompts for a user
async function _getUserPrompts(
  userEmail: string,
  limit: number = 50
): Promise<PromptRecord[]> {
  const clickhouse = getClickHouseClient()
  if (!clickhouse) return []

  const result = await clickhouse.query({
    query: `
      SELECT
        prompt_id,
        session_id,
        user_email,
        team,
        timestamp,
        prompt_text,
        prompt_length,
        project_path
      FROM ai_prompts
      WHERE user_email = {userEmail:String}
      ORDER BY timestamp DESC
      LIMIT {limit:UInt32}
    `,
    query_params: { userEmail, limit },
    format: 'JSONEachRow',
  })
  return result.json()
}

export const getUserPrompts = unstable_cache(
  _getUserPrompts,
  ['user-prompts'],
  { revalidate: 30 }
)

// Get user prompt statistics
async function _getUserPromptStats(
  userEmail: string,
  days: number = 30
): Promise<PromptStats> {
  const clickhouse = getClickHouseClient()
  if (!clickhouse) {
    return {
      total_prompts: 0,
      avg_length: 0,
      unique_sessions: 0,
      top_projects: [],
    }
  }

  const statsResult = await clickhouse.query({
    query: `
      SELECT
        count() as total_prompts,
        avg(prompt_length) as avg_length,
        count(DISTINCT session_id) as unique_sessions
      FROM ai_prompts
      WHERE user_email = {userEmail:String}
        AND timestamp >= now() - INTERVAL {days:UInt32} DAY
    `,
    query_params: { userEmail, days },
    format: 'JSONEachRow',
  })
  const stats = (await statsResult.json() as { total_prompts: number; avg_length: number; unique_sessions: number }[])[0] || {
    total_prompts: 0,
    avg_length: 0,
    unique_sessions: 0,
  }

  const projectsResult = await clickhouse.query({
    query: `
      SELECT
        project_path as project,
        count() as count
      FROM ai_prompts
      WHERE user_email = {userEmail:String}
        AND timestamp >= now() - INTERVAL {days:UInt32} DAY
        AND project_path != ''
      GROUP BY project_path
      ORDER BY count DESC
      LIMIT 5
    `,
    query_params: { userEmail, days },
    format: 'JSONEachRow',
  })
  const topProjects = await projectsResult.json() as { project: string; count: number }[]

  return {
    total_prompts: Number(stats.total_prompts),
    avg_length: Number(stats.avg_length),
    unique_sessions: Number(stats.unique_sessions),
    top_projects: topProjects,
  }
}

export const getUserPromptStats = unstable_cache(
  _getUserPromptStats,
  ['user-prompt-stats'],
  { revalidate: 60 }
)

// Get team prompt trends
async function _getTeamTrends(
  team: string,
  days: number = 14
): Promise<TeamTrend[]> {
  const clickhouse = getClickHouseClient()
  if (!clickhouse) return []

  const result = await clickhouse.query({
    query: `
      SELECT
        toDate(timestamp) as date,
        count() as total_prompts,
        count(DISTINCT user_email) as unique_users,
        avg(prompt_length) as avg_length
      FROM ai_prompts
      WHERE team = {team:String}
        AND timestamp >= now() - INTERVAL {days:UInt32} DAY
      GROUP BY date
      ORDER BY date DESC
    `,
    query_params: { team, days },
    format: 'JSONEachRow',
  })
  return result.json()
}

export const getTeamTrends = unstable_cache(
  _getTeamTrends,
  ['team-trends'],
  { revalidate: 60 }
)

// Get team's top prompt patterns (for AI coaching)
async function _getTeamPromptPatterns(
  team: string,
  limit: number = 100
): Promise<PromptRecord[]> {
  const clickhouse = getClickHouseClient()
  if (!clickhouse) return []

  const result = await clickhouse.query({
    query: `
      SELECT
        prompt_id,
        session_id,
        user_email,
        team,
        timestamp,
        prompt_text,
        prompt_length,
        project_path
      FROM ai_prompts
      WHERE team = {team:String}
        AND timestamp >= now() - INTERVAL 7 DAY
      ORDER BY timestamp DESC
      LIMIT {limit:UInt32}
    `,
    query_params: { team, limit },
    format: 'JSONEachRow',
  })
  return result.json()
}

export const getTeamPromptPatterns = unstable_cache(
  _getTeamPromptPatterns,
  ['team-prompt-patterns'],
  { revalidate: 120 }
)

// Search prompts by keyword
export async function searchPrompts(
  userEmail: string,
  keyword: string,
  limit: number = 20
): Promise<PromptRecord[]> {
  const clickhouse = getClickHouseClient()
  if (!clickhouse) return []

  const result = await clickhouse.query({
    query: `
      SELECT
        prompt_id,
        session_id,
        user_email,
        team,
        timestamp,
        prompt_text,
        prompt_length,
        project_path
      FROM ai_prompts
      WHERE user_email = {userEmail:String}
        AND prompt_text ILIKE {pattern:String}
      ORDER BY timestamp DESC
      LIMIT {limit:UInt32}
    `,
    query_params: {
      userEmail,
      pattern: `%${keyword}%`,
      limit
    },
    format: 'JSONEachRow',
  })
  return result.json()
}
