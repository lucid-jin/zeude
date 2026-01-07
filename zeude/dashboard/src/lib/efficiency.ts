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
 * Components (33% each):
 * - Work Quality: 1 - retry_density (lower retries = better)
 * - Context Efficiency: 1 / growth_rate (less context explosion = better)
 * - Cost Efficiency: output_tokens / cost_usd (more output per dollar = better)
 *
 * @param metrics - The efficiency metrics to calculate from
 * @returns Object containing the composite score and individual components
 */
export function calculateEfficiencyScore(metrics: EfficiencyMetrics): EfficiencyScoreResult {
  const { retryDensity, growthRate, outputTokens, costUsd } = metrics

  // 1. Work Quality (33%): 1 - retry_density (capped at 0 minimum)
  const workQuality = Math.max(0, 1 - retryDensity)

  // 2. Context Efficiency (33%): 1 / growth_rate (capped at 1 max, growth_rate min 1)
  const contextEfficiency = Math.min(1, 1 / Math.max(growthRate, 1))

  // 3. Cost Efficiency (33%): output_tokens / cost_usd, normalized
  // If cost is 0 (free users), use neutral value of 0.5
  let costEfficiency: number
  if (costUsd <= 0) {
    costEfficiency = 0.5 // Neutral value for free users
  } else {
    const tokensPerDollar = outputTokens / costUsd
    costEfficiency = Math.min(1, tokensPerDollar / TOKENS_PER_DOLLAR_TARGET)
  }

  // Calculate composite efficiency score (0-100)
  // Equal weight: 33% each component
  const efficiencyScore = Math.round(
    (workQuality * 33.33) + (contextEfficiency * 33.33) + (costEfficiency * 33.34)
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
