import { expect, test, type Page } from "@playwright/test";

// Logged-in flows against the demo accounts (DEMO_DATA=1): the code is always 123456,
// and an email with "+pack" starts with a 10-class pack. Booking rules themselves are tested in supabase/tests.

let n = 0;
const uniqueEmail = (tag = "") => `parent${Date.now()}${n++}${tag}@example.com`;

async function logIn(page: Page, email: string, next = "/classes") {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send me a code" }).click();
  await expect(page.getByRole("heading", { name: "check your email" })).toBeVisible();
  await page.getByLabel("your code").fill("123456");
  await page.getByRole("button", { name: "Log in" }).click();
}

async function fillDetails(page: Page, name = "Lan Pham") {
  await expect(page.getByRole("heading", { name: "your details" })).toBeVisible();
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Mobile number").fill("090 555 1234");
  await page.getByRole("button", { name: "Zalo" }).click();
  await page.getByRole("button", { name: "Save and see classes" }).click();
}

async function nextWeek(page: Page) {
  const label = await page.locator(".stepper strong").textContent();
  await page.getByRole("link", { name: "Next week", exact: true }).click();
  await expect(page.locator(".stepper strong")).not.toHaveText(label!);
}

/** A class at least a few days ahead, so the free-cancellation time hasn't passed. */
async function openBookableClass(page: Page, kind: "classes" | "open-play" = "classes") {
  await page.goto(`/classes?filter=${kind}`);
  await nextWeek(page);
  await page.locator(".session-card", { hasNot: page.locator(".full-label") }).first().getByRole("link").click();
  await page.getByRole("link", { name: kind === "classes" ? "Book this class" : "Book open play" }).click();
}

test("first login asks for your details once, then greets you", async ({ page }) => {
  const email = uniqueEmail();
  await logIn(page, email);
  await fillDetails(page);
  await expect(page.getByRole("heading", { name: "hi lan" })).toBeVisible();
  await page.goto("/menu");
  await expect(page.getByText("Lan Pham")).toBeVisible();
  await expect(page.getByText("+84905551234")).toBeVisible();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("link", { name: "Log in" })).toBeVisible(); // logged out (the login page skips people still logged in)
  await logIn(page, email);
  await expect(page.getByRole("heading", { name: "hi lan" })).toBeVisible();
});

test("a wrong code is refused", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(uniqueEmail());
  await page.getByRole("button", { name: "Send me a code" }).click();
  await page.getByLabel("your code").fill("000000");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.locator(".error-text")).toContainText("That code didn't work");
});

test("bookings and packages need a login", async ({ page }) => {
  await page.goto("/bookings");
  await expect(page).toHaveURL(/\/login\?next=%2Fbookings/);
  await page.goto("/packages");
  await expect(page).toHaveURL(/\/login\?next=%2Fpackages/);
});

test("book a class with a pack, then cancel it and get the credit back", async ({ page, browser }) => {
  await logIn(page, uniqueEmail("+pack"));
  await fillDetails(page);
  await openBookableClass(page);
  await expect(page.getByText("1 credit from your 10-class pack")).toBeVisible();
  await expect(page.getByText(/^Free cancellation until 21:00 on/)).toBeVisible();
  await page.getByRole("button", { name: "Confirm booking" }).click();

  await expect(page.getByRole("heading", { name: "you're booked, Lan" })).toBeVisible();
  // C9: on a phone, "Keep the village on your phone" (Android: one tap, or the steps).
  await expect(page.getByText("Keep the village on your phone")).toBeVisible();
  await expect(page.getByRole("button", { name: "Not now" })).toBeVisible();
  // Add to calendar (Jack, 3 Nov): Google Calendar filled in, no file download; Apple Calendar only on Apple devices.
  const google = page.getByRole("link", { name: "Add to Google Calendar" });
  await expect(google).toHaveAttribute("href", /^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE&text=.+&dates=\d{8}T\d{6}Z%2F\d{8}T\d{6}Z&location=/);
  await expect(page.getByRole("link", { name: "Add to Apple Calendar" })).toHaveCount(0); // the phone test is an Android
  const ics = await page.request.get(page.url().replace(/\/booked\/([^/?]+).*/, "/bookings/$1/calendar"));
  expect(ics.headers()["content-type"]).toContain("text/calendar");
  expect(ics.headers()["content-disposition"]).toMatch(/^inline/);
  await page.getByRole("link", { name: "See my bookings" }).click();

  await expect(page.locator(".booking-row")).toHaveCount(1);
  // On an iPhone, each upcoming booking also offers Apple Calendar (opens the calendar's own "Add" sheet).
  const iphone = await (await browser.newContext({ storageState: await page.context().storageState(),
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" })).newPage();
  await iphone.goto("/bookings");
  await expect(iphone.locator(".booking-row").getByRole("link", { name: "Add to Apple Calendar" })).toHaveAttribute("href", /^\/bookings\/[^/]+\/calendar$/);
  await expect(iphone.locator(".booking-row").getByRole("link", { name: "Add to Google Calendar" })).toBeVisible();

  // Change list #3: the timetable shows "Booked" for it, leading to the booking, not to a second booking.
  await page.goto("/classes?filter=classes");
  await nextWeek(page);
  const bookedCard = page.locator(".session-card", { has: page.locator(".booked-pill") });
  await expect(bookedCard).toHaveCount(1);
  await expect(bookedCard.locator(".booked-pill")).toHaveText("✓ Booked");
  await expect(bookedCard.getByRole("link", { name: "Book", exact: true })).toHaveCount(0);
  await bookedCard.locator(".booked-pill").click();
  await expect(page).toHaveURL(/\/bookings#booking-/);
  await page.goto("/classes?view=week");
  await nextWeek(page);
  await page.locator(".week-block.booked").click();
  await expect(page.getByText("You're booked into this session.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Book this class" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "See my booking" })).toHaveAttribute("href", /\/bookings#booking-/);

  await page.goto("/packages");
  await expect(page.locator(".big-number")).toHaveText("9");
  await page.goto("/bookings");
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page.getByText("Your credit goes back to your 10-class pack.")).toBeVisible();
  await page.getByRole("button", { name: "Yes, cancel it" }).click();
  await expect(page.getByText("Booking cancelled.")).toBeVisible();
  await expect(page.getByText("No upcoming bookings.")).toBeVisible();
  await page.goto("/classes?filter=classes");
  await nextWeek(page);
  await expect(page.locator(".booked-pill")).toHaveCount(0);
  await page.goto("/packages");
  await expect(page.locator(".big-number")).toHaveText("10");
});

test("change #66: a new customer without a pack pays by QR to confirm the place", async ({ page }) => {
  await logIn(page, uniqueEmail());
  await fillDetails(page);
  await openBookableClass(page);
  await expect(page.locator(".pay-box")).toContainText("450,000 ₫");
  await expect(page.locator(".pay-box")).toContainText("You'll pay by QR on the next step to confirm your place.");
  await expect(page.locator(".pay-box")).not.toContainText("Pay on the day");
  await page.getByRole("button", { name: "Continue to payment" }).click();
  // Held, not confirmed: no cash option, only the QR or "Contact us".
  await expect(page.getByRole("heading", { name: /one more step/ })).toBeVisible();
  await expect(page.getByText("Pay to confirm your place")).toBeVisible();
  await expect(page.getByRole("button", { name: /QR not working/ })).toHaveCount(0);
  await page.goto("/bookings");
  await expect(page.locator(".booking-row")).toContainText("450,000 ₫");
  await expect(page.locator(".booking-row")).toContainText("Pay to confirm");
  await page.getByRole("link", { name: "Pay now by QR" }).click();
  await expect(page.getByRole("img", { name: /QR code to pay 450,000 ₫/ })).toBeVisible();
  // "I've paid" confirms the place.
  await page.getByRole("button", { name: "I've paid" }).click();
  await page.goto("/bookings");
  await expect(page.locator(".booking-row")).not.toContainText("Pay to confirm");
  await expect(page.locator(".booking-row")).toContainText("Payment sent");
});

test("change #66: can't pay by QR? Contact us holds the place and tells the studio", async ({ page }) => {
  await logIn(page, uniqueEmail());
  await fillDetails(page);
  await openBookableClass(page);
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await page.getByRole("button", { name: "Can't pay by QR? Contact us" }).click();
  await expect(page.getByText(/We'll message you soon to sort out payment/)).toBeVisible();
  await page.goto("/bookings");
  await expect(page.locator(".booking-row")).toContainText("We'll be in touch");
});

test("open play: add a child, 150,000 per child", async ({ page }) => {
  await logIn(page, uniqueEmail());
  await fillDetails(page);
  await openBookableClass(page, "open-play");
  await expect(page.getByRole("button", { name: /Confirm booking|Continue to payment/ })).toBeDisabled();
  await page.getByLabel("Child's name").fill("Bao");
  await page.getByLabel("Month and year of birth").fill("2025-01");
  await page.getByRole("button", { name: "Add child" }).click();
  await page.getByLabel(/Bao/).check();
  await expect(page.locator(".pay-box")).toContainText("150,000 ₫");
  // Changes #64 and #66: Open Play ahead of time is paid by QR to confirm, like a class.
  await expect(page.locator(".pay-box")).toContainText("You'll pay by QR on the next step to confirm your place.");
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await expect(page.getByText("You + Bao")).toBeVisible();
  await expect(page.getByText("Pay to confirm your place")).toBeVisible();
  await page.getByRole("link", { name: "Pay now by QR" }).or(page.getByRole("button", { name: "Pay now by QR" })).first().click();
  await expect(page.getByRole("img", { name: /QR code to pay 150,000 ₫/ })).toBeVisible();
});

test("book as a guest: one unconfirmed booking at a time", async ({ page }) => {
  const email = uniqueEmail();
  const guestBook = async () => {
    await openBookableClass(page);
    await page.getByRole("link", { name: "Book as a guest" }).click();
    await page.getByLabel("Your name").fill("Linh Tran");
    await page.getByLabel("Mobile number").fill("0901234567");
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Continue to payment" }).click();
  };
  await guestBook();
  await expect(page.getByRole("heading", { name: "one more step" })).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  await page.goto("/classes?filter=classes");
  await nextWeek(page);
  await nextWeek(page);
  await page.locator(".session-card", { hasNot: page.locator(".full-label") }).first().getByRole("link").click();
  await page.getByRole("link", { name: "Book this class" }).click();
  await page.getByRole("link", { name: "Book as a guest" }).click();
  await page.getByLabel("Your name").fill("Linh Tran");
  await page.getByLabel("Mobile number").fill("0901234567");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await expect(page.locator(".error-text")).toContainText("You already have a booking to pay on the day");
  // An error never wipes what was typed.
  await expect(page.getByLabel("Your name")).toHaveValue("Linh Tran");
  await expect(page.getByLabel("Email")).toHaveValue(email);
});

test("customers edit their own details from the menu (email stays with staff)", async ({ page }) => {
  await logIn(page, uniqueEmail(), "/menu");
  await fillDetails(page);
  await page.goto("/menu");
  await page.getByRole("link", { name: "Edit my details" }).click();
  await expect(page.getByLabel("Your name")).toHaveValue("Lan Pham");
  await expect(page.getByLabel("Email")).toHaveAttribute("readonly", "");
  await page.getByLabel("Your name").fill("Lan Pham Nguyen");
  await page.getByRole("button", { name: "Call" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Details saved.")).toBeVisible();
  await expect(page.getByText("Lan Pham Nguyen")).toBeVisible();
});

test("the menu's back button and the Classes tab return to where you were", async ({ page }) => {
  await logIn(page, uniqueEmail(), "/packages");
  await fillDetails(page);
  await page.goto("/packages");
  await page.getByRole("link", { name: "Menu" }).click();
  await page.getByRole("link", { name: "Close menu" }).click();
  await expect(page).toHaveURL(/\/packages$/);

  await page.goto("/classes");
  await nextWeek(page);
  const week = await page.locator(".stepper strong").textContent();
  await page.getByRole("navigation", { name: "Main sections" }).getByRole("link", { name: "Bookings" }).click();
  await page.getByRole("navigation", { name: "Main sections" }).getByRole("link", { name: "Classes" }).click();
  await expect(page.locator(".stepper strong")).toHaveText(week!);
});

test("C11: on iPhone, customers subscribe to all their bookings in Apple Calendar; Android doesn't show it", async ({ page, browser }) => {
  await logIn(page, `cal${Date.now()}@example.com`, "/bookings");
  await fillDetails(page);
  await page.goto("/bookings");
  await expect(page.getByText("Add all my bookings to Apple Calendar")).toHaveCount(0); // Android (Jack, 3 Nov: Apple only)
  const iphone = await (await browser.newContext({ storageState: await page.context().storageState(),
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" })).newPage();
  await iphone.goto("/bookings");
  await iphone.getByRole("button", { name: "Subscribe in Apple Calendar" }).click();
  await expect(iphone.getByRole("link", { name: "Open Apple Calendar" })).toHaveAttribute("href", /^webcal:\/\/[^/]+\/api\/calendar\/[0-9a-f]{64}\.ics$/);
  await expect(iphone.getByText(/Google/)).toHaveCount(0); // no Google subscription (no bookings yet, so no per-booking button either)
});

test("staying logged in: the home page doesn't offer Log in to someone logged in, and the login page skips ahead", async ({ page }) => {
  await logIn(page, `stay${Date.now()}@example.com`, "/classes");
  await fillDetails(page);
  await page.goto("/"); // where the home screen app opens
  await expect(page.getByRole("link", { name: "Log in" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "My bookings" })).toHaveAttribute("href", "/bookings");
  await page.goto("/login?next=%2Fbookings");
  await expect(page).toHaveURL(/\/bookings$/);
});
