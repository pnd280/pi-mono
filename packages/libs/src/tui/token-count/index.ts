export function formatTokenCount(count: number): string {
  if (count < 1000) return String(count);
  if (count < 10_000) return `${(count / 1000).toFixed(1)}k`;
  if (count < 1_000_000) return `${Math.round(count / 1000)}k`;
  if (count < 10_000_000) return `${(count / 1_000_000).toFixed(1)}M`;

  return `${Math.round(count / 1_000_000)}M`;
}

type TokenUsage = {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  cacheHitPercent?: number | undefined;
  cost?: number;
};

export function formatTokenUsage(usage: TokenUsage): string[] {
  const { cacheRead = 0, cacheWrite = 0, cacheHitPercent, cost = 0 } = usage;
  const counts = [
    ["↑", usage.input],
    ["↓", usage.output],
    ["R", cacheRead],
    ["W", cacheWrite]
  ] as const;

  return [
    ...counts.flatMap(([prefix, count]) =>
      count > 0 ? [`${prefix}${formatTokenCount(count)}`] : []
    ),
    ...((cacheRead > 0 || cacheWrite > 0) && cacheHitPercent !== undefined
      ? [`CH${cacheHitPercent.toFixed(1)}%`]
      : []),
    ...(cost > 0 ? [`$${cost.toFixed(3)}`] : [])
  ];
}
