import { describe, expect, it } from "vitest";
import { summarizeDashboard } from "../src/dashboardMetrics";

describe("dashboard metrics", () => {
  it("returns an honest empty summary for a new account", () => {
    expect(summarizeDashboard(0, [])).toEqual({
      projectCount: 0, totalDeployments: 0, activeDeployments: 0,
      successfulDeployments: 0, failedDeployments: 0, completedDeployments: 0, successRate: null
    });
  });

  it("keeps project counts when projects have no deployments", () => {
    const summary = summarizeDashboard(3, []);
    expect(summary.projectCount).toBe(3);
    expect(summary.totalDeployments).toBe(0);
    expect(summary.successRate).toBeNull();
  });

  it("reports confirmed successful outcomes and excludes active requests from rate", () => {
    const summary = summarizeDashboard(2, [
      { status: "SUCCEEDED", _count: { _all: 3 } },
      { status: "FAILED", _count: { _all: 1 } },
      { status: "QUEUED", _count: { _all: 2 } },
      { status: "RUNNING", _count: { _all: 1 } }
    ]);
    expect(summary).toMatchObject({ totalDeployments: 7, activeDeployments: 3, successfulDeployments: 3, failedDeployments: 1, successRate: 75 });
  });

  it("reports failed deployments without converting them to successes", () => {
    const summary = summarizeDashboard(1, [{ status: "FAILED", _count: { _all: 2 } }]);
    expect(summary).toMatchObject({ totalDeployments: 2, successfulDeployments: 0, failedDeployments: 2, successRate: 0 });
  });

  it("counts runner stages as active and SUCCESS as a successful outcome", () => {
    const summary = summarizeDashboard(1, [
      { status: "BUILDING", _count: { _all: 1 } },
      { status: "SUCCESS", _count: { _all: 2 } },
      { status: "SUCCEEDED", _count: { _all: 1 } }
    ]);
    expect(summary).toMatchObject({ activeDeployments: 1, successfulDeployments: 3, completedDeployments: 3, successRate: 100 });
  });
});
