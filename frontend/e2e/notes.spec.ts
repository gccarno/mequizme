import { expect, test } from "@playwright/test";

const shots = process.env.E2E_SHOTS;
const snap = async (page: import("@playwright/test").Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
};

test("report a misleading question mid-exam, then fix its key after and get rescored", async ({ page }) => {
  await page.goto("/");
  await page.locator(".pack-row", { hasText: "Section 1 Quiz 1" }).getByRole("button", { name: "Timed" }).click();
  await expect(page.getByText("Question 1 of 10")).toBeVisible();

  // Typing in the report box must not pick answers.
  await page.getByRole("button", { name: "Report a problem" }).click();
  await page.getByRole("button", { name: "Wrong answer key" }).click();
  await page.getByLabel("What's wrong (optional)").fill("a b c d: I think A is right");
  await expect(page.getByText("0 of 10 answered")).toBeVisible();
  await snap(page, "20-report");
  await page.getByRole("button", { name: "Report problem" }).click();
  await expect(page.locator(".qnote")).toContainText("I think A is right");
  await expect(page.getByRole("link", { name: /Notes\s*1/ })).toBeVisible();
  // No editing mid-exam: it would show the key.
  await expect(page.getByRole("button", { name: "Edit question" })).toHaveCount(0);

  await page.keyboard.press("a"); // key is B
  await page.getByRole("button", { name: /^Question 10,/ }).click();
  await page.getByRole("button", { name: "Review and submit" }).click();
  await page.getByRole("button", { name: "Submit exam" }).click();
  await expect(page.getByText("0 of 10 correct")).toBeVisible();

  await page.getByRole("tab", { name: "Reported (1)" }).click();
  await expect(page.locator(".review-item")).toHaveCount(1);
  await page.getByRole("button", { name: "Edit question" }).click();
  await page.getByLabel("A is correct").check();
  await expect(page.getByText(/rescores the answers/)).toBeVisible();
  await snap(page, "21-edit");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved. Rescored 1 answer in 1 quiz.")).toBeVisible();
  await expect(page.getByText("1 of 10 correct")).toBeVisible();
  await expect(page.locator(".qnote")).toContainText("Wrong answer key, fixed");

  await page.getByRole("link", { name: "Notes" }).click();
  await expect(page.getByText("No open reports.")).toBeVisible();
  await page.getByRole("tab", { name: "All notes and reports" }).click();
  await expect(page.locator(".review-item")).toHaveCount(1);
  await snap(page, "22-notes-page");
});
