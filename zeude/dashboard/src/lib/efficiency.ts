/**
 * Efficiency Score Calculation Utilities
 *
 * Shared logic for calculating composite efficiency scores
 * used by both /api/admin/analytics/efficiency and /api/leaderboard
 */

// Cost efficiency normalization: tokens per dollar target
// Based on Anthropic pricing (~$15/1M output tokens = ~66,666 tokens/$1)
// Target efficiency: 50,000 tokens/$1 (75% of theoretical max)
export const TOKENS_PER_DOLLAR_TARGET = 50000

// Score thresholds for UI display
export const EFFICIENCY_THRESHOLDS = {
  excellent: 80,  // green
  good: 60,       // yellow
  // below 60 = red
}

export interface EfficiencyMetrics {
  retryDensity: number
  growthRate: number
  outputTokens: number
  costUsd: number
}

export interface EfficiencyScoreResult {
  efficiencyScore: number
  costEfficiency: number
  workQuality: number
  contextEfficiency: number
}

/**
 * Calculate composite efficiency score from metrics
 *
 * Components (weighted):
 * - Work Quality (15%): 1 - retry_density (lower retries = better)
 *   Note: Reduced weight because current retry detection heuristic is unreliable
 *   (catches normal multi-turn interactions, not just actual retries)
 * - Context Efficiency (42.5%): 1 / growth_rate (less context explosion = better)
 * - Cost Efficiency (42.5%): output_tokens / cost_usd (more output per dollar = better)
 *
 * @param metrics - The efficiency metrics to calculate from
 * @returns Object containing the composite score and individual components
 */
export function calculateEfficiencyScore(metrics: EfficiencyMetrics): EfficiencyScoreResult {
  const { retryDensity, growthRate, outputTokens, costUsd } = metrics

  // 1. Work Quality (15%): 1 - retry_density (capped at 0 minimum)
  // Reduced weight: current heuristic conflates retries with normal multi-turn work
  const workQuality = Math.max(0, 1 - retryDensity)

  // 2. Context Efficiency (42.5%): 1 / growth_rate (capped at 1 max, growth_rate min 1)
  const contextEfficiency = Math.min(1, 1 / Math.max(growthRate, 1))

  // 3. Cost Efficiency (42.5%): output_tokens / cost_usd, normalized
  // If cost is 0 (free users), use neutral value of 0.5
  let costEfficiency: number
  if (costUsd <= 0) {
    costEfficiency = 0.5 // Neutral value for free users
  } else {
    const tokensPerDollar = outputTokens / costUsd
    costEfficiency = Math.min(1, tokensPerDollar / TOKENS_PER_DOLLAR_TARGET)
  }

  // Calculate composite efficiency score (0-100)
  // Weights: Work Quality 15%, Context 42.5%, Cost 42.5%
  const efficiencyScore = Math.round(
    (workQuality * 15) + (contextEfficiency * 42.5) + (costEfficiency * 42.5)
  )

  return {
    efficiencyScore,
    costEfficiency,
    workQuality,
    contextEfficiency,
  }
}

/**
 * Get CSS color class for efficiency score
 *
 * @param score - Efficiency score (0-100)
 * @returns Tailwind CSS color class
 */
export function getEfficiencyColorClass(score: number): string {
  if (score >= EFFICIENCY_THRESHOLDS.excellent) return 'text-green-600'
  if (score >= EFFICIENCY_THRESHOLDS.good) return 'text-yellow-600'
  return 'text-red-600'
}
