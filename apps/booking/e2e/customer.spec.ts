import { expect, test } from "@playwright/test";

// These run against the demo data (DEMO_DATA=1), a repeating week of classes and open play.

/** A Vietnam date a week from today, for "the first bookable class" (this week can be all gone at the weekend). */
const nextWeek = () => new Date(Date.now() + 7 * 3600000 + 7 * 86400000).toISOString().slice(0, 10);

test("home shows upcoming sessions and where to find us", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "coming up" })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Book:/ }).first()).toBeVisible();
  await expect(page.locator(".session-card")).toHaveCount(6);
  await expect(page.locator(".session-card .full-label")).toHaveCount(0); // only sessions people can still book
  await expect(page.getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute("href", /maps/);
});

test("timetable list: sessions by day, filters, and Full instead of Book", async ({ page }) => {
  await page.goto("/classes");
  await expect(page.getByRole("heading", { name: "classes" })).toBeVisible();
  await expect(page.getByRole("link", { name: "List" })).toHaveAttribute("aria-current", "page");
  // Open play shows the price, never places left.
  const openPlay = page.locator(".session-card", { hasText: "Open Play" }).first();
  await expect(openPlay).toContainText("150,000 ₫ per child");
  await expect(openPlay).not.toContainText("places left");
  await page.getByRole("link", { name: "Open play", exact: true }).click();
  await expect(page.locator(".session-card", { hasText: "Pilates" })).toHaveCount(0);
  await page.getByRole("link", { name: "Classes", exact: true }).first().click();
  await expect(page.locator(".session-card", { hasText: "Open Play" })).toHaveCount(0);
});

test("timetable can't go back before this week or beyond the booking window", async ({ page }) => {
  await page.goto("/classes");
  await expect(page.getByRole("link", { name: "Previous week" })).toHaveCount(0);
  for (let i = 0; i < 6; i++) {
    const next = page.getByRole("link", { name: "Next week", exact: true });
    if ((await next.count()) === 0) break;
    const label = await page.locator(".stepper strong").textContent();
    await next.click();
    await expect(page.locator(".stepper strong")).not.toHaveText(label!);
  }
  await expect(page.getByRole("link", { name: "Next week", exact: true })).toHaveCount(0);
});

test("list shows one calendar week, with See next week at the bottom", async ({ page }) => {
  await page.goto("/classes");
  const thisWeek = await page.locator(".stepper strong").textContent();
  await page.getByRole("link", { name: "See next week" }).click();
  await expect(page.locator(".stepper strong")).not.toHaveText(thisWeek!);
  const date = new URL(page.url()).searchParams.get("date")!;
  expect(new Date(`${date}T00:00:00Z`).getUTCDay()).toBe(1); // a Monday
  await expect(page.locator(".day-label").first()).toHaveText(/^\w+ \d+ \w+$/);
  await expect(page.getByRole("link", { name: "Previous week" })).toHaveCount(1);
});

test("week and month views", async ({ page }) => {
  await page.goto("/classes?view=week");
  await expect(page.locator(".week-col")).toHaveCount(7);
  await expect(page.locator(".week-block").first()).toBeVisible();
  await page.getByRole("link", { name: "Month" }).click();
  await expect(page.locator(".month-cell").first()).toBeVisible();
  await expect(page.locator(".month-cell.later").first()).toBeVisible();
});

test("team feedback 2 Nov: the filter and the day you're on stay when you change view", async ({ page }) => {
  await page.goto("/classes");
  const pills = page.locator(".pills");
  await pills.getByRole("link", { name: "Open play", exact: true }).click();
  await expect(pills.getByRole("link", { name: "Open play", exact: true })).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "Week", exact: true }).click();
  await expect(page.locator(".week-grid")).toBeVisible();
  await expect(pills.getByRole("link", { name: "Open play", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".week-block.kind-class")).toHaveCount(0);
  await page.getByRole("link", { name: "Month", exact: true }).click();
  await expect(page.locator(".month-grid")).toBeVisible();
  await expect(pills.getByRole("link", { name: "Open play", exact: true })).toHaveAttribute("aria-current", "page");
  // Pick a day next week in Month, then List shows that week, still Open play only.
  await pills.getByRole("link", { name: "All", exact: true }).click();
  await expect(pills.getByRole("link", { name: "All", exact: true })).toHaveAttribute("aria-current", "page");
  const nextWeek = new Date(Date.now() + 7 * 3600000 + 8 * 86400000).toISOString().slice(0, 10);
  await page.goto(`/classes?view=month&day=${nextWeek}&filter=open-play`);
  await page.getByRole("link", { name: "List", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`date=${nextWeek}`));
  await expect(page).toHaveURL(/filter=open-play/);
  await expect(page.locator(".session-card").first()).toBeVisible();
  await expect(page.locator(".session-card", { hasText: "Open Play" }).first()).toBeVisible();
});

test("team feedback 2 Nov: the guest form keeps what you typed through the menu and the privacy policy; children can be removed", async ({ page }) => {
  await page.goto(`/classes?filter=classes&date=${nextWeek()}`); // this week can be all gone at the weekend
  await page.locator(".session-card", { hasNot: page.locator(".full-label") }).first().getByRole("link").click();
  await page.getByRole("link", { name: "Book this class" }).click();
  await page.getByRole("link", { name: "Book as a guest" }).click();
  await expect(page).toHaveURL(/\/guest$/);
  const guestUrl = page.url();
  await page.getByLabel("Your name").fill("Lan Nguyen");
  await page.getByLabel("Mobile number").fill("0901234567");
  await page.getByRole("button", { name: "Zalo" }).click();
  await page.getByText(/Add your child/).click();
  await page.getByText(/Add another child/).click();
  // Team feedback 4 Nov: no future birth months; the cancellation terms sit next to the privacy policy.
  const thisMonth = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
  await expect(page.getByLabel("Month and year of birth").first()).toHaveAttribute("max", thisMonth);
  await expect(page.getByRole("link", { name: "cancellation terms" })).toHaveAttribute("href", "/terms");
  await page.getByLabel("Child's name").first().fill("Bao");
  await page.getByLabel("Child's name").nth(1).fill("Mai");
  // Remove child 1: child 2 (Mai) stays and becomes child 1.
  await page.getByRole("button", { name: "Remove child 1" }).click();
  await expect(page.getByLabel("Child's name")).toHaveCount(1);
  await expect(page.getByLabel("Child's name")).toHaveValue("Mai");

  // Menu and back.
  await page.getByRole("link", { name: "Menu" }).click();
  await expect(page.getByRole("heading", { name: "menu" })).toBeVisible();
  await page.getByRole("link", { name: "Close" }).click();
  await expect(page).toHaveURL(guestUrl);
  await expect(page.getByLabel("Your name")).toHaveValue("Lan Nguyen");
  await expect(page.getByLabel("Mobile number")).toHaveValue("0901234567");
  await expect(page.getByRole("button", { name: "Zalo" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Child's name")).toHaveValue("Mai");

  // Privacy policy and Back.
  await page.getByRole("link", { name: "privacy policy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page).toHaveURL(guestUrl);
  await expect(page.getByLabel("Your name")).toHaveValue("Lan Nguyen");
  await expect(page.getByLabel("Child's name")).toHaveValue("Mai");
});

test("team feedback 2 Nov: Questions about this class, then closing the menu, returns to the class", async ({ page }) => {
  await page.goto(`/classes?filter=classes&date=${nextWeek()}`); // this week can be all gone at the weekend
  await page.locator(".session-card", { hasNot: page.locator(".full-label") }).first().getByRole("link").click();
  await expect(page).toHaveURL(/\/classes\/[^/?]+\?/);
  const classUrl = page.url();
  await page.getByRole("link", { name: /Questions about this class/ }).click();
  await expect(page.getByRole("heading", { name: "menu" })).toBeVisible();
  await page.getByRole("link", { name: "Close" }).click();
  await expect(page).toHaveURL(classUrl);
});

test("team feedback 2 Nov: Vietnamese opening hours", async ({ page }) => {
  await page.goto("/menu?lang=vi");
  await expect(page.getByText("Mở cửa mỗi ngày 8:30–17:00")).toBeVisible();
  await expect(page.getByText("Every day 8:30–17:00")).toHaveCount(0);
});

test("session details", async ({ page }) => {
  await page.goto(`/classes?filter=classes&date=${nextWeek()}`); // this week can be all gone at the weekend
  await page.locator(".session-card", { hasNot: page.locator(".full-label") }).first().getByRole("link").click(); // not Full or Closed
  await expect(page.getByRole("link", { name: "Book this class" })).toBeVisible();
  await expect(page.getByText("1 class credit, or 450,000 ₫ on the day")).toBeVisible();
  await expect(page.getByRole("link", { name: /Questions about this class/ })).toBeVisible();
  await expect(page.locator(".tagline")).toHaveText("Move, strengthen & bond"); // the class type's tagline (3 Nov)
});

test("menu has message us links from the studio settings", async ({ page }) => {
  await page.goto("/menu");
  await expect(page.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", /wa\.me/);
  await expect(page.getByRole("link", { name: "Email" })).toHaveAttribute("href", /^mailto:/);
  await page.getByRole("button", { name: "Tiếng Việt" }).click();
  await expect(page.getByRole("heading", { name: "nhắn cho chúng tôi" })).toBeVisible();
});

test("hire the studio writes the WhatsApp message (from an hour to a full day, up to 15 people)", async ({ page }) => {
  await page.goto("/hire");
  await expect(page.getByText(/full day/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Send on WhatsApp" })).toBeDisabled();
  const send = page.getByRole("link", { name: "Send on WhatsApp" });
  await page.getByLabel("Date").fill("2026-12-05");
  await page.getByLabel("Time and how long").fill("the full day");
  await expect(page.getByText("Up to 15 people")).toBeVisible();
  await page.getByLabel("Group size").fill("20");
  await expect(page.getByText(/We can host up to 15 people/)).toBeVisible();
  await page.getByLabel("Group size").fill("12");
  await expect(send).toHaveAttribute("href", /text=.*2026-12-05.*the%20full%20day.*12/);
  // Kept if they look at the menu and come back.
  await page.getByRole("link", { name: "Menu" }).click();
  await page.getByRole("link", { name: "Close" }).click();
  await expect(page.getByLabel("Time and how long")).toHaveValue("the full day");
});

test("Back from a class returns to the week you were looking at", async ({ page }) => {
  await page.goto("/classes");
  const thisWeek = await page.locator(".stepper strong").textContent();
  await page.getByRole("link", { name: "See next week" }).click();
  await expect(page.locator(".stepper strong")).not.toHaveText(thisWeek!); // wait for next week to load
  const week = await page.locator(".stepper strong").textContent();
  await page.locator(".session-card", { hasNot: page.locator(".full-label") }).first().getByRole("link").click();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.locator(".stepper strong")).toHaveText(week!);
});

test("team feedback 30 Oct: ?lang=vi from the website opens the booking site in Vietnamese; menu links back to the website", async ({ page }) => {
  await page.goto("/classes?lang=vi");
  await expect(page).toHaveURL(/\/classes$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
  await page.goto("/menu?lang=en");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("link", { name: "The Village website" })).toHaveAttribute("href", /thevillagesaigon\.com\/en$/);
  await expect(page.locator(".message-icon svg").first()).toBeVisible();
});

test("logging in to book shows which class you're booking", async ({ page }) => {
  await page.goto("/classes?filter=classes");
  await page.getByRole("link", { name: "See next week" }).click();
  await expect(page).toHaveURL(/date=/);
  const card = page.locator(".session-card", { hasNot: page.locator(".full-label") }).first();
  const title = (await card.locator(".session-title").textContent())!.trim();
  await card.getByRole("link").click();
  await page.getByRole("link", { name: "Book this class" }).click();
  await expect(page.getByRole("heading", { name: "log in" })).toBeVisible();
  await expect(page.locator(".summary")).toContainText("You're booking");
  await expect(page.locator(".summary")).toContainText(new RegExp(title, "i"));
});

test("C9: the site can be saved to the home screen with its own icon", async ({ page, request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ short_name: "The Village", display: "standalone", start_url: "/" });
  for (const icon of manifest.icons) expect((await request.get(icon.src)).status(), icon.src).toBe(200);
  await page.goto("/");
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "The Village");
});

test.describe("C9 on an iPhone", () => {
  test.use({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
  test("the menu shows how to add it to the home screen in Safari", async ({ page }) => {
    await page.goto("/menu");
    await expect(page.getByText("Keep the village on your phone")).toBeVisible();
    await page.getByRole("button", { name: "Show me how" }).click();
    await expect(page.getByText(/tap the Share button/)).toBeVisible();
    await expect(page.getByText(/Add to Home Screen/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Not now" })).toHaveCount(0); // the menu always offers it
  });
});

test("team feedback 9 Nov: places only show when few are left, and the class page follows", async ({ page }) => {
  await page.goto(`/classes?date=${nextWeek()}`);
  // Demo week: Dance Fit (Tue) has 2 of 10 left, Mum & Baby Yoga (Tue) 7 of 10 (no test books either).
  const danceFit = page.locator(".session-card", { hasText: "Dance Fit" }).first();
  await expect(danceFit.locator(".session-hint")).toHaveText("Only 2 places left");
  const yoga = page.locator(".session-card", { hasText: "Mum & Baby Yoga" }).first();
  await expect(yoga).toBeVisible();
  await expect(yoga).not.toContainText(/place/);
  await expect(page.getByText(/of 10 places left/)).toHaveCount(0);
  await danceFit.getByRole("link").first().click();
  await expect(page.locator(".details")).toContainText("Only 2 places left");
});

test("change #45: the terms and privacy policy, in English and Vietnamese, with the live rules", async ({ page }) => {
  await page.goto("/terms?lang=en");
  await expect(page.getByRole("heading", { name: "booking and cancellation terms" })).toBeVisible();
  await expect(page.getByText("Free until 21:00 the evening before.")).toBeVisible();
  await expect(page.locator(".policy-table")).toContainText("10-class pack");
  await expect(page.getByText(/for up to 15 people/)).toBeVisible();
  await expect(page.getByText(/PLACEHOLDER/)).toHaveCount(0);
  await page.goto("/privacy");
  await expect(page.getByText("While you have an account, and for 2 years after your last visit.")).toBeVisible();
  await expect(page.getByText(/We don't send marketing emails/)).toBeVisible();
  await page.goto("/terms?lang=vi");
  await expect(page.getByText(/Huỷ miễn phí trước 21:00 tối hôm trước/)).toBeVisible();
  await page.goto("/privacy");
  await expect(page.getByText(/2 năm kể từ lần bạn đến gần nhất/)).toBeVisible();
});

test("change #64: an Open Play drop-in as a guest is asked to pay 150,000 by QR too", async ({ page }) => {
  await page.goto("/classes?filter=open-play");
  const thisWeek = await page.locator(".stepper strong").textContent();
  await page.getByRole("link", { name: "Next week", exact: true }).click();
  await expect(page.locator(".stepper strong")).not.toHaveText(thisWeek!);
  await page.locator(".session-card", { hasNot: page.locator(".full-label") }).first().getByRole("link").click();
  await page.getByRole("link", { name: "Book open play" }).click();
  await page.getByRole("link", { name: "Book as a guest" }).click();
  await page.getByLabel("Your name").fill(`QR Play ${Date.now()}`);
  await page.getByLabel("Mobile number").fill(`09${String(Date.now()).slice(-8)}`);
  await page.getByRole("button", { name: "Zalo" }).click();
  await page.getByLabel("Email").fill(`play${Date.now()}@example.com`);
  await page.getByLabel(/Child's name|Name of your child|Child.*name/i).first().fill("Bao");
  await expect(page.getByText("You'll pay by QR on the next step to confirm your place.")).toBeVisible();
  await page.getByRole("button", { name: /^(Book|Continue to payment)/ }).click();
  await expect(page.getByRole("heading", { name: "one more step" })).toBeVisible();
  await expect(page.getByText("Pay to confirm your place")).toBeVisible();
  await expect(page.getByText(/150,000 ₫ · we're holding your place/)).toBeVisible();
  await page.getByRole("button", { name: "Pay now by QR" }).click();
  await expect(page.getByRole("img", { name: /QR code to pay 150,000 ₫ to Vietcombank/ })).toBeVisible();
});

test("change #64/#66: a new guest pays by QR to confirm; staff see 'says paid, not checked yet'", async ({ page, browser }) => {
  const name = `QR ${Date.now()}`;
  await page.goto("/classes?filter=classes");
  const thisWeek = await page.locator(".stepper strong").textContent();
  await page.getByRole("link", { name: "Next week", exact: true }).click();
  await expect(page.locator(".stepper strong")).not.toHaveText(thisWeek!);
  await page.locator(".session-card", { hasNot: page.locator(".full-label") }).first().getByRole("link").click();
  await page.getByRole("link", { name: "Book this class" }).click();
  await page.getByRole("link", { name: "Book as a guest" }).click();
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Mobile number").fill(`09${String(Date.now()).slice(-8)}`);
  await page.getByRole("button", { name: "Zalo" }).click();
  await page.getByLabel("Email").fill(`qr${Date.now()}@example.com`);
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await expect(page.getByRole("heading", { name: "one more step" })).toBeVisible();

  // Change #66: a new customer has to pay to confirm. No cash option: "Contact us" instead.
  await expect(page.getByText("Pay to confirm your place")).toBeVisible();
  await page.getByRole("button", { name: "Can't pay by QR? Contact us" }).click();
  await expect(page.getByText(/We'll message you soon to sort out payment/)).toBeVisible();
  // Changed their mind: the QR with the amount and reference.
  await page.getByRole("button", { name: "Pay by QR after all" }).click();
  await expect(page.getByRole("img", { name: /QR code to pay 450,000 ₫ to Vietcombank/ })).toBeVisible();
  const reference = (await page.locator(".pay-details dd").last().textContent())!.replace("Copy", "").trim();
  expect(reference).toMatch(/^VILLAGE [0-9A-F]{6}$/);
  await page.getByRole("button", { name: "I've paid" }).click();
  await expect(page.getByText("Payment sent")).toBeVisible();

  // Staff see it on the get-in-touch list, with the note to look for in the bank app.
  const staff = await (await browser.newContext()).newPage();
  await staff.goto("/staff/login");
  await staff.getByLabel("Email").fill("manager@village.test");
  await staff.getByRole("button", { name: "Send me a code" }).click();
  await staff.getByLabel("your code").fill("123456");
  await staff.getByRole("button", { name: "Log in" }).click();
  await expect(staff.locator(".contact-row", { hasText: name })).toContainText(`Says paid, not checked yet · 450,000 ₫ · ${reference}`);
});

test("change #63: a class in its last hour says Message us; Open Play on now says Happening now and can still be booked", async ({ page }) => {
  await page.goto("/classes");
  // The class about to start: no Book, a Message us button instead of the old "Closed".
  const soon = page.locator(".session-card", { hasText: "Last-minute class" });
  await expect(soon).toContainText("Starts soon: ask if there's a spot");
  await expect(soon).not.toContainText("Closed");
  await expect(soon.getByRole("link", { name: /^Book:/ })).toHaveCount(0);
  // Open Play on now: a status line, and Book is still there.
  const live = page.locator(".session-card", { hasText: "Open Play (on now)" });
  await expect(live).toContainText("Happening now · come and join us");
  await expect(live.getByRole("link", { name: /^Book:/ })).toBeVisible();
  // Message us opens the chooser (the menu's message links).
  await soon.getByRole("link", { name: /^Message us/ }).click();
  await expect(page.getByRole("heading", { name: "message us" })).toBeVisible();
  await expect(page.getByRole("link", { name: "WhatsApp" })).toBeVisible();
});

test("change #63: the class page says to message us in the last hour; the Open Play on now page still has Book", async ({ page }) => {
  await page.goto("/classes/demo-soon");
  await expect(page.getByText(/starts within the hour, so online booking has closed/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Message us", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Book this class" })).toHaveCount(0);

  await page.goto("/classes/demo-play-now");
  await expect(page.getByText("Happening now · come and join us")).toBeVisible();
  await page.getByRole("link", { name: "Book open play" }).click();
  // Logged out, Book goes to log in first, saying which session it is for.
  await expect(page.getByRole("heading", { name: "log in" })).toBeVisible();
  await expect(page.locator(".summary")).toContainText(/Open Play \(on now\)/);
});

test("change #63: in Vietnamese too", async ({ page }) => {
  await page.goto("/classes?lang=vi");
  await expect(page.locator(".session-card", { hasText: "Last-minute class" })).toContainText("Sắp bắt đầu: hỏi xem còn chỗ không");
  await expect(page.locator(".session-card", { hasText: "Open Play (on now)" })).toContainText("Đang diễn ra · mời bạn đến chơi cùng");
});

