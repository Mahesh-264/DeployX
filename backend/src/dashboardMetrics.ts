export type DeploymentStatusCount = { status: string; _count: { _all: number } };

export function summarizeDashboard(projectCount: number, statusCounts: DeploymentStatusCount[]) {
  const byStatus = Object.fromEntries(statusCounts.map(item => [item.status, item._count._all]));
  const successfulDeployments = (byStatus.SUCCESS ?? 0) + (byStatus.SUCCEEDED ?? 0);
  const failedDeployments = byStatus.FAILED ?? 0;
  const completedDeployments = successfulDeployments + failedDeployments;
  return {
    projectCount,
    totalDeployments: Object.values(byStatus).reduce((sum, count) => sum + count, 0),
    activeDeployments: ["QUEUED", "INITIALIZING", "BUILDING", "DEPLOYING", "VERIFYING", "RUNNING"].reduce((sum, status) => sum + (byStatus[status] ?? 0), 0),
    successfulDeployments,
    failedDeployments,
    completedDeployments,
    successRate: completedDeployments ? Math.round(successfulDeployments / completedDeployments * 100) : null
  };
}

export function fillDailyActivity(from: Date, days: number, rows: { day: Date; count: number }[]) {
  const counts = new Map(rows.map(row => [row.day.toISOString().slice(0, 10), row.count]));
  return Array.from({ length: days }, (_, index) => {
    const day = new Date(from);
    day.setUTCDate(day.getUTCDate() + index);
    const key = day.toISOString().slice(0, 10);
    return { date: key, count: counts.get(key) ?? 0 };
  });
}
