import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("ControlRoom Live Reviewer Desk E2E", () => {
  test("streaming + citations with highlighted span and asOf", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("signin-user-a").click();
    await expect(page.getByTestId("principal-badge")).toContainText("user_a");

    await page.locator("#backend-select").selectOption("citeright");
    await page
      .locator("#desk-prompt")
      .fill("What is the RBI periodic KYC updation cadence for low-risk customers?");
    await page.getByTestId("submit-prompt-btn").click();

    await expect(page.getByTestId("run-status-pill")).toHaveText("completed", {
      timeout: 20_000,
    });
    await expect(page.getByTestId("streamed-answer")).toContainText("RBI-MD-KYC-2016-18");
    await expect(page.getByTestId("citation-asof").first()).toContainText("2026-10-15");
    await expect(page.getByTestId("highlighted-source-span").first()).toBeVisible();
  });

  test("inline approval with highlighted span + asOf, two-user ACL isolation, and sub-minute feedback", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByTestId("signin-user-a").click();
    await expect(page.getByTestId("principal-badge")).toContainText("tenant_a");

    await page.locator("#backend-select").selectOption("dutybound");
    await page.locator("#scenario-select").selectOption("happy_approval");
    await page
      .locator("#desk-prompt")
      .fill("Assess KYC periodic updation for tenant_a and create remediation ticket");
    await page.getByTestId("submit-prompt-btn").click();

    await expect(page.getByTestId("run-status-pill")).toHaveText("awaiting_approval", {
      timeout: 20_000,
    });

    // Citation, highlighted span, and asOf must render inside the inline approval context.
    const approvalCard = page.locator('[data-testid^="approval-card-"]').first();
    await expect(approvalCard).toBeVisible();
    await expect(approvalCard.getByTestId("highlighted-source-span")).toBeVisible();
    await expect(approvalCard.getByTestId("citation-asof")).toContainText("2026-10-15");

    // Approve and verify completion + Holdout feedback emission.
    await approvalCard.locator('[data-testid^="approve-btn-"]').click();
    await expect(page.getByTestId("run-status-pill")).toHaveText("completed", {
      timeout: 20_000,
    });
    await expect(page.getByTestId("feedback-status-banner")).toContainText("Holdout");

    // Explicit two-user test: User B (tenant_b, read-only) must never access tenant_a clauses.
    await page.getByTestId("signin-user-b").click();
    await expect(page.getByTestId("principal-badge")).toContainText("tenant_b");
    await page.locator("#backend-select").selectOption("citeright");
    await page.locator("#desk-prompt").fill("tenant_a CTL-KYC-04 internal bank memo");
    await page.getByTestId("submit-prompt-btn").click();
    await expect(page.getByTestId("run-status-pill")).toHaveText("completed", {
      timeout: 20_000,
    });
    await expect(page.getByTestId("streamed-answer")).not.toContainText("CTL-KYC-04 schedules");
  });

  test("explicit POST Stop cancels mid-tool run cleanly", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("signin-user-a").click();
    await page.locator("#backend-select").selectOption("dutybound");
    await page.locator("#scenario-select").selectOption("mid_tool_interrupt");
    await page.locator("#desk-prompt").fill("Run slow scan and wait for explicit stop");
    await page.getByTestId("submit-prompt-btn").click();

    await expect(page.getByTestId("stop-run-btn")).toBeEnabled({ timeout: 10_000 });
    await page.getByTestId("stop-run-btn").click();

    await expect(page.getByTestId("run-status-pill")).toHaveText("cancelled", {
      timeout: 15_000,
    });
  });

  test("server-resident reattach by run_id after page reload with zero duplicate tool steps", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByTestId("signin-user-a").click();
    await page.locator("#backend-select").selectOption("dutybound");
    await page.locator("#scenario-select").selectOption("happy_approval");
    await page.locator("#desk-prompt").fill("Verify KYC periodic updation reattach flow");
    await page.getByTestId("submit-prompt-btn").click();

    await expect(page.getByTestId("run-status-pill")).toHaveText("awaiting_approval", {
      timeout: 20_000,
    });
    await expect(page).toHaveURL(/run_id=run_/);

    const toolCountBefore = await page.locator('[data-testid^="tool-step-"]').count();
    expect(toolCountBefore).toBeGreaterThanOrEqual(1);

    // Reload browser page completely and verify reattach by run_id.
    await page.reload();
    await expect(page.getByTestId("run-status-pill")).toHaveText("awaiting_approval", {
      timeout: 20_000,
    });
    const toolCountAfter = await page.locator('[data-testid^="tool-step-"]').count();
    expect(toolCountAfter).toBe(toolCountBefore);

    // Complete approval after reload to confirm live server state survived disconnect.
    await page.locator('[data-testid^="approve-btn-"]').first().click();
    await expect(page.getByTestId("run-status-pill")).toHaveText("completed", {
      timeout: 20_000,
    });
  });

  test("zero serious or critical axe-core accessibility violations across all 5 routes", async ({
    page,
  }) => {
    for (const route of ["/", "/approvals", "/traces", "/evals", "/voice"]) {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
      const severe = results.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      );
      expect(severe, `Axe violations on ${route}: ${JSON.stringify(severe)}`).toEqual([]);
    }
  });
});
