import { expect, test } from "@playwright/test";

const shots = process.env.E2E_SHOTS;
const snap = async (page: import("@playwright/test").Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
};

test("pause a timed exam, then end it early and review only what was answered", async ({ page }) => {
  await page.goto("/");
  await page.locator(".pack-row", { hasText: "Section 1 Quiz 1" }).getByRole("button", { name: "Timed" }).click();
  await expect(page.getByText("Question 1 of 10")).toBeVisible();

  await page.keyboard.press("b");
  await page.getByRole("button", { name: "Next question" }).click();
  await page.keyboard.press("a");
  await expect(page.getByText("2 of 10 answered")).toBeVisible();

  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByRole("heading", { name: "Exam paused" })).toBeVisible();
  await expect(page.getByRole("timer")).toHaveAccessibleName(/paused/);
  await expect(page.getByText("Question 2 of 10")).toBeHidden();
  const frozen = await page.getByRole("timer").textContent();
  await page.waitForTimeout(1500);
  await expect(page.getByRole("timer")).toHaveText(frozen!);
  await page.keyboard.press("c"); // keys do nothing while paused
  await snap(page, "23-paused");

  await page.reload(); // the pause is kept on the server
  await expect(page.getByRole("heading", { name: "Exam paused" })).toBeVisible();
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(page.getByText("Question 3 of 10")).toBeVisible(); // back at the first unanswered one
  await expect(page.getByText("2 of 10 answered")).toBeVisible();

  await page.getByRole("button", { name: "End early" }).click();
  await expect(page.getByText(/Only the 2 questions you answered will be scored/)).toBeVisible();
  await snap(page, "24-end-early");
  await page.getByRole("button", { name: "End and see results" }).click();
  await expect(page.getByText(/^[0-2] of 2 correct$/)).toBeVisible(); // notes.spec may have changed Q1's key
  await expect(page.getByText("Ended early after 2 of 10 questions.")).toBeVisible();
  await page.getByRole("tab", { name: /^All/ }).click();
  await expect(page.locator(".review-item")).toHaveCount(2);
  await snap(page, "25-early-review");

  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByText("Timed, ended early (2 of 10)")).toBeVisible();
});

test("ending an exam before answering anything discards it", async ({ page }) => {
  await page.goto("/");
  await page.locator(".pack-row", { hasText: "Section 1 Quiz 1" }).getByRole("button", { name: "Timed" }).click();
  await page.getByRole("button", { name: "End early" }).click();
  await expect(page.getByText(/nothing to score/)).toBeVisible();
  await page.getByRole("button", { name: "Discard exam" }).click();
  await expect(page.locator(".pack-row").first()).toBeVisible();
});
