import { expect, test, type Browser, type Page } from "@playwright/test";

// Change #65: "I've paid" is only a claim. Once the class has started and nothing is recorded, managers get a
// "check the bank" list: record the payment (Found it) or "Didn't pay". Demo data (DEMO_DATA=1); code 123456.

const uid = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`;

async function managerPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/staff/login");
  await page.getByLabel("Email").fill("manager@village.test");
  await page.getByRole("button", { name: "Send me a code" }).click();
  await page.getByLabel("your code").fill("123456");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: /\d{1,2} \w+/ }).first()).toBeVisible();
  return page;
}

/** A customer is booked into the class that is on now (staff override), then taps "I've paid" on their own screen. */
async function saysPaid(browser: Browser, staff: Page, name: string): Promise<string> {
  const email = `chk${uid()}@example.com`;
  await staff.goto("/staff/customers/new");
  await staff.getByLabel("Name", { exact: true }).fill(name);
  await staff.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await staff.getByLabel(/^Email/).fill(email);
  await staff.getByRole("button", { name: "Save customer" }).click();
  await expect(staff.getByText("Customer added.")).toBeVisible();
  await staff.goto("/staff/book?session=demo-now");
  await staff.getByLabel("Customer: name, phone or email").fill(name);
  await staff.getByRole("button", { name }).click();
  await staff.getByLabel(/Override booking times/).check();
  await staff.getByRole("button", { name: "Book", exact: true }).click();
  await expect(staff.getByText("Booked in.")).toBeVisible();

  const customer = await (await browser.newContext()).newPage();
  await customer.goto(`/login?next=${encodeURIComponent("/bookings")}`);
  await customer.getByLabel("Email").fill(email);
  await customer.getByRole("button", { name: "Send me a code" }).click();
  await customer.getByLabel("your code").fill("123456");
  await customer.getByRole("button", { name: "Log in" }).click();
  await customer.getByRole("link", { name: "Pay now by QR" }).click();
  await expect(customer.getByRole("img", { name: /QR code to pay 450,000 ₫/ })).toBeVisible();
  await customer.getByRole("button", { name: "I've paid" }).click();
  await expect(customer.getByText("Payment sent")).toBeVisible();
  return name;
}

test("check the bank: a started class with a says-paid booking is listed; Found it records the payment, Didn't pay clears the tag", async ({ browser }) => {
  const staff = await managerPage(browser);
  const paid = await saysPaid(browser, staff, `Paid ${uid()}`);
  const noShow = await saysPaid(browser, staff, `Nothing ${uid()}`);

  await staff.goto("/staff");
  const card = staff.locator("section", { has: staff.getByRole("heading", { name: /check the bank/ }) });
  await expect(card).toBeVisible();
  const rowPaid = card.locator(".list-row", { hasText: paid });
  const rowNone = card.locator(".list-row", { hasText: noShow });
  await expect(rowPaid).toContainText("450,000 ₫");
  await expect(rowPaid).toContainText(/look for VILLAGE [0-9A-F]{6}/);
  await expect(rowNone).toBeVisible();

  // Found it: recorded, off the list, shows as paid on the customer's page.
  await rowPaid.getByRole("button", { name: "Found it: record 450,000 ₫" }).click();
  await expect(rowPaid).toHaveCount(0);
  await staff.goto("/staff/sessions/demo-now/check-in");
  await expect(staff.locator(".checkin-row", { hasText: paid })).toContainText("Paid");
  await expect(staff.locator(".checkin-row", { hasText: paid })).not.toContainText("Says paid");

  // Didn't pay: off the list, still unpaid, no says-paid tag.
  await staff.goto("/staff");
  await staff.locator("section", { has: staff.getByRole("heading", { name: /check the bank/ }) }).locator(".list-row", { hasText: noShow })
    .getByRole("button", { name: "Didn't pay" }).click();
  await expect(staff.locator(".list-row", { hasText: noShow }).filter({ hasText: "look for VILLAGE" })).toHaveCount(0);
  await staff.goto("/staff/sessions/demo-now/check-in");
  await expect(staff.locator(".checkin-row", { hasText: noShow })).toContainText("Pay on the day");
  await expect(staff.locator(".checkin-row", { hasText: noShow })).not.toContainText("Says paid");
});

test("instructors don't see the check-the-bank list", async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/staff/login");
  await page.getByLabel("Email").fill("instructor@village.test");
  await page.getByRole("button", { name: "Send me a code" }).click();
  await page.getByLabel("your code").fill("123456");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("navigation", { name: "Staff menu" }).or(page.getByRole("navigation", { name: "Staff sections" })).first()).toBeAttached();
  await expect(page.getByRole("heading", { name: /check the bank/ })).toHaveCount(0);
});
