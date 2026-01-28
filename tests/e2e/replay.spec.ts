import { expect, test } from "@playwright/test";

test.describe("Static Replay Mode (bhaskarjha.dev zero-egress)", () => {
  test("plays ?recording=dutybound-approval&at=4 and full approval branch with zero off-origin requests", async ({
    page,
  }) => {
    const baseUrl = process.env.REPLAY_BASE_URL ?? "http://127.0.0.1:3105";
    const baseOrigin = new URL(baseUrl).origin;
    const offOriginRequests: string[] = [];

    page.on("request", (req) => {
      const reqUrl = new URL(req.url());
      if (reqUrl.origin !== baseOrigin && !req.url().startsWith("data:")) {
        offOriginRequests.push(req.url());
      }
    });

    await page.goto(`${baseUrl}/?recording=dutybound-approval&at=4`);
    await expect(page.getByTestId("citation-asof").first()).toContainText("2026-10-15", {
      timeout: 15_000,
    });
    await expect(page.getByTestId("highlighted-source-span").first()).toBeVisible();

    await page.goto(`${baseUrl}/?recording=dutybound-approval`);
    await expect(page.getByTestId("run-status-pill")).toHaveText("awaiting_approval", {
      timeout: 15_000,
    });
    await page.locator('[data-testid^="approve-btn-"]').first().click();
    await expect(page.getByTestId("run-status-pill")).toHaveText("completed", {
      timeout: 15_000,
    });

    expect(offOriginRequests).toEqual([]);
  });
});
