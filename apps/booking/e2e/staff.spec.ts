import { expect, test, type Page } from "@playwright/test";

// Staff app against the demo store (DEMO_DATA=1): manager@village.test (Phuong) and instructor@village.test (Mai).

async function staffLogin(page: Page, email: string) {
  await page.goto("/staff/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send me a code" }).click();
  await page.getByLabel("your code").fill("123456");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("navigation", { name: "Staff menu" }).or(page.getByRole("navigation", { name: "Staff sections" })).first()).toBeAttached();
}

const uid = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`;

test("customers can't get into the staff app", async ({ page }) => {
  await page.goto("/staff/login");
  await page.getByLabel("Email").fill(`parent${uid()}@example.com`);
  await page.getByRole("button", { name: "Send me a code" }).click();
  await page.getByLabel("your code").fill("123456");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText("This email isn't a staff account")).toBeVisible();
});

test("dashboard: get-in-touch toggle: no answer, Not contacted → Contacted ✓ (stays all day), tap again to undo", async ({ page, browser }) => {
  // A guest books from the customer site.
  const guest = await (await browser.newContext()).newPage();
  const name = `Guest ${uid()}`;
  await guest.goto("/classes?filter=classes");
  // Wait for the week to really change, or this can pick a class today inside the 1-hour cut-off.
  const thisWeek = await guest.locator(".stepper strong").textContent();
  await guest.getByRole("link", { name: "Next week", exact: true }).click();
  await expect(guest.locator(".stepper strong")).not.toHaveText(thisWeek!);
  await guest.locator(".session-card", { hasNot: guest.locator(".full-label") }).first().getByRole("link").click();
  await guest.getByRole("link", { name: "Book this class" }).click();
  await guest.getByRole("link", { name: "Book as a guest" }).click();
  await guest.getByLabel("Your name").fill(name);
  await guest.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await guest.getByRole("button", { name: "Zalo" }).click();
  await guest.getByLabel("Email").fill(`g${uid()}@example.com`);
  await guest.getByRole("button", { name: "Continue to payment" }).click();
  await expect(guest.getByRole("heading", { name: "one more step" })).toBeVisible();
  // Change #66: a new customer's place is held until they pay by QR; "Contact us" puts them on the list.
  await guest.getByRole("button", { name: "Can't pay by QR? Contact us" }).click();
  await expect(guest.getByText(/We'll message you soon to sort out payment/)).toBeVisible();

  await staffLogin(page, "manager@village.test");
  // Change #49: every booking also shows under latest bookings.
  await expect(page.locator(".activity-row", { hasText: name })).toContainText(/booked .* · (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} [A-Z][a-z]{2}, \d{1,2}:\d{2}/);
  await expect(page.locator(".activity-row", { hasText: name })).toContainText("pay on the day · guest, online");
  const row = page.locator(".contact-row", { hasText: name });
  await expect(row).toContainText("Can't pay by QR");
  await expect(row).toContainText("place held until");
  await expect(row).toContainText("prefers Zalo");
  await expect(row).toContainText(/(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} [A-Z][a-z]{2}, \d{1,2}:\d{2}/); // the date too (Jack, 10 Nov)
  await expect(row.getByRole("link", { name: "Zalo" })).toHaveAttribute("href", /zalo\.me\/09/);
  // Tried by phone, no answer: still "Not contacted", with the try shown.
  await row.getByLabel("How").selectOption("call");
  await row.getByRole("button", { name: "No answer" }).click();
  await expect(row).toContainText("No answer · last tried by phone by");
  await expect(row.getByRole("button", { name: "Not contacted" })).toHaveAttribute("aria-pressed", "false");
  // Got them on WhatsApp: the button turns to Contacted ✓ in place, saying how and who.
  await row.getByLabel("How").selectOption("whatsapp");
  await row.getByRole("button", { name: "Not contacted" }).click();
  await expect(row.getByRole("button", { name: "Contacted ✓" })).toHaveAttribute("aria-pressed", "true");
  await expect(row).toContainText("✓ Contacted on WhatsApp by");
  await expect(row.getByRole("button", { name: "No answer" })).toHaveCount(0);
  // Tap it again: back to Not contacted.
  await row.getByRole("button", { name: "Contacted ✓" }).click();
  await expect(row.getByRole("button", { name: "Not contacted" })).toBeVisible();
  const todo = row;
  // The customer page keeps the history.
  await todo.getByRole("link", { name }).click();
  const history = page.locator("section", { has: page.getByRole("heading", { name: "getting in touch" }) });
  await expect(history).toContainText("Contacted undone");
  await expect(history).toContainText("Contacted (WhatsApp)");
  await expect(history).toContainText("No answer (Call)");
});

test("create a weekly session, then refuse an overlapping one", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  await page.goto("/staff/calendar");
  await page.getByRole("link", { name: "+ New session" }).click();
  const title = `Yoga ${uid()}`;
  await page.getByLabel("Title").fill(title);
  // A quiet time slot on a date well ahead.
  const d = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
  await page.getByLabel("Date").fill(d);
  await page.getByLabel("Start").fill("06:00");
  await page.getByLabel("Length (minutes)").fill("45");
  await page.getByRole("button", { name: "Every week" }).click();
  const until = new Date(Date.now() + 34 * 86400000).toISOString().slice(0, 10);
  await page.getByLabel("Until").fill(until);
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByText(/Created [23] sessions/)).toBeVisible();

  await page.goto(`/staff/sessions/new?date=${d}`);
  await page.getByLabel("Title").fill("Clash");
  await page.getByLabel("Start").fill("06:15");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.locator(".notice-error")).toContainText("overlaps another session");
});

test("drag a session on the calendar to move it", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  const d = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
  await page.goto(`/staff/sessions/new?date=${d}`);
  const title = `Move me ${uid()}`;
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Start").fill("07:00");
  await page.getByLabel("Length (minutes)").fill("30");
  await page.getByRole("button", { name: "Create" }).click();
  await page.goto(`/staff/calendar?view=day&date=${d}`);
  const block = page.locator(".staff-block", { hasText: title });
  await expect(block).toContainText("7:00");
  let question = "";
  page.once("dialog", (dialog) => { question = dialog.message(); void dialog.accept(); });
  const box = (await block.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 20, box.y + 8 + 28, { steps: 5 }); // half an hour lower (56px per hour)
  await expect(page.locator(".staff-col.dragging")).toHaveCount(1); // stays visible, even over another day
  await page.mouse.up();
  await expect(page.locator(".staff-block", { hasText: title })).toContainText("7:30");
  // Jack, 4 Nov: the question says from when, to when, and that nobody is emailed when nobody is booked.
  expect(question).toMatch(/^Move .+\nfrom .+, 7:00\nto .+, 7:30\?/);
  expect(question).toContain("Nobody is booked, so no emails are sent.");
});

test("add a customer, sell a pack, book them in and check them in", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  const name = `Walk In ${uid()}`;
  await page.goto("/staff/customers/new");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByText("Customer added.")).toBeVisible();

  await page.getByText("Sell a pack").click();
  await page.getByLabel("Pack", { exact: true }).selectOption({ index: 1 });
  await page.getByRole("button", { name: "Sell and record payment" }).click();
  await expect(page.getByText(/Pack sold and payment recorded/)).toBeVisible();
  const packs = page.locator("section", { has: page.getByRole("heading", { name: "packs" }) });
  await expect(packs.locator(".list-row", { hasText: "10-class pack" })).toContainText("10 of 10 left");

  await page.getByRole("link", { name: "Book in" }).click();
  const session = page.getByLabel("Session");
  const option = await session.locator("option", { hasText: /Pilates Flow/ }).nth(3).getAttribute("value");
  await session.selectOption(option!);
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expect(packs.locator(".list-row", { hasText: "10-class pack" })).toContainText("9 of 10 left");

  // Before the day: only Cancel booking (team feedback 29 Oct), and the credits show when choosing the customer.
  await page.goto(`/staff/sessions/${option}/check-in`);
  const future = page.locator(".checkin-row", { hasText: name });
  await expect(future.getByRole("button", { name: "Cancel booking" })).toBeVisible();
  await expect(future.getByRole("button", { name: /Here|No-show/ })).toHaveCount(0);
  await expect(page.getByText("Here and No-show appear on the day of the session.")).toBeVisible();

  // On the day: the class going on now.
  await page.goto(`/staff/book?session=demo-now`);
  await page.getByLabel("Customer: name, phone or email").fill(name);
  await page.getByRole("button", { name }).click();
  await expect(page.getByText(/10-class pack: 9 credits left/)).toBeVisible();
  await page.getByLabel(/Override booking times/).check();
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expect(page.getByText("Booked in.")).toBeVisible();
  const row = () => page.locator(".checkin-row", { hasText: name });
  await row().getByRole("button", { name: "Here" }).click();
  await expect(row().getByRole("button", { name: /Here/ })).toHaveAttribute("aria-pressed", "true");
  await expect(row().getByRole("button", { name: /Here/ })).toHaveText("Here ✓ · undo");
  await row().getByRole("button", { name: /Here/ }).click(); // undo
  await expect(row().getByRole("button", { name: "Here" })).toHaveAttribute("aria-pressed", "false");
  await expect(row().getByRole("button", { name: /Late cancel|Cancel booking/ })).toBeVisible();
});

async function pickPack(page: Page, name: string) {
  const select = page.getByLabel("Pack", { exact: true });
  await select.selectOption((await select.locator("option", { hasText: name }).first().getAttribute("value"))!);
}

// Change #40 (Jack, 10 Nov): a pack bought on the day counts today's class, even after check-in or payment.
async function dropInToday(page: Page, name: string, pay: boolean) {
  await page.goto("/staff/customers/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByText("Customer added.")).toBeVisible();
  const profile = page.url();
  await page.goto(`/staff/book?session=demo-now`);
  await page.getByLabel("Customer: name, phone or email").fill(name);
  await page.getByRole("button", { name }).click();
  await page.getByLabel(/Override booking times/).check();
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expect(page.getByText("Booked in.")).toBeVisible();
  const row = page.locator(".checkin-row", { hasText: name });
  await row.getByRole("button", { name: "Here" }).click();
  await expect(row.getByRole("button", { name: /Here/ })).toHaveAttribute("aria-pressed", "true");
  if (pay) {
    await row.getByRole("button", { name: /^Record/ }).click();
    await expect(page.locator(".checkin-row", { hasText: name }).getByRole("button", { name: /^Record/ })).toHaveCount(0);
  }
  await page.goto(profile);
  await page.getByText("Sell a pack").click();
}

test("change #40: a pack sold after check-in counts today's unpaid drop-in", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  await dropInToday(page, `After Class ${uid()}`, false);
  await pickPack(page, "10-class pack");
  await page.getByRole("button", { name: "Sell and record payment" }).click();
  await expect(page.getByText(/Practice class \(on now\) \(.+\) is counted in it: 9 of 10 credits left/)).toBeVisible();
});

test("change #40: a drop-in paid today comes off the pack price when ticked", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  await dropInToday(page, `Paid Then Pack ${uid()}`, true);
  await expect(page.getByText(/Paid today for a drop-in: Practice class \(on now\)/)).toBeVisible();
  await pickPack(page, "10-class pack");
  await expect(page.getByLabel(/Count today's Practice class/)).toBeChecked();
  await expect(page.getByText(/Take 3,550,000 ₫ now \(4,000,000 ₫ less 450,000 ₫ already paid\)/)).toBeVisible();
  await page.getByRole("button", { name: "Sell and record payment" }).click();
  await expect(page.getByText(/is counted in it: 9 of 10 credits left/)).toBeVisible();
});

test("change #43: a manager books someone into a class that finished yesterday: attended", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  const name = `Late ${uid()}`;
  await page.goto("/staff/customers/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByText("Customer added.")).toBeVisible();
  await page.getByRole("link", { name: "Book in", exact: true }).click();
  const session = page.getByLabel("Session");
  const past = session.locator("optgroup option", { hasText: /Pilates Flow/ }).first(); // never a full one
  await session.selectOption((await past.getAttribute("value"))!);
  await expect(page.getByText(/This class has already finished/)).toBeVisible();
  await expect(page.getByLabel(/Override booking times/)).toHaveCount(0);
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expect(page.getByText("Booked in.")).toBeVisible();
  const history = page.locator("section", { has: page.getByRole("heading", { name: "history" }) });
  await expect(history.locator(".list-row").first()).toContainText("Attended");
});

test("change #55: a class from last week counts in a pack bought afterwards (Dakota's case)", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  const name = `Counted ${uid()}`;
  await page.goto("/staff/customers/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByText("Customer added.")).toBeVisible();
  const profile = page.url();
  await page.getByRole("link", { name: "Book in", exact: true }).click();
  const session = page.getByLabel("Session");
  // A class from an earlier day: a pack sold on the same day counts today's class by itself (change #40), which is
  // right but not what this test is about, and which classes have finished today depends on the time of day.
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", weekday: "short", day: "numeric", month: "short" }).formatToParts(new Date());
  const get = (t: string) => parts.find((x) => x.type === t)!.value;
  const todayLabel = new RegExp(`^\\s*${get("weekday")}\\s+${get("day")}\\s+${get("month")}\\b`);
  const earlier = session.locator("optgroup option", { hasText: /Pilates Flow/ }).filter({ hasNotText: todayLabel });
  await session.selectOption((await earlier.first().getAttribute("value"))!);
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expect(page.getByText("Booked in.")).toBeVisible();
  const history = page.locator("section", { has: page.getByRole("heading", { name: "history" }) });
  await expect(history.locator(".list-row").first()).toContainText("Drop-in, unpaid");
  // No pack yet: nothing to count it in.
  await expect(history.getByText("Count in a pack")).toHaveCount(0);

  await page.goto(profile);
  await page.getByText("Sell a pack").click();
  await pickPack(page, "10-class pack");
  const from = new Date(Date.now() - 9 * 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel("Valid from", { exact: true }).fill(from);
  await page.getByRole("button", { name: "Sell and record payment" }).click();
  await expect(page.getByText(/10 of 10 credits/)).toBeVisible();

  await history.getByText("Count in a pack").click();
  await history.getByRole("button", { name: "Use a credit from their pack" }).click();
  await expect(page.getByText("Counted in their pack.")).toBeVisible();
  await expect(history.locator(".list-row").first()).toContainText("1 credit · 10-class pack");
});

test("change #55: instructors don't see Count in a pack", async ({ page }) => {
  await staffLogin(page, "instructor@village.test");
  await page.goto("/staff/customers");
  await page.locator("a[href^='/staff/customers/']").first().click();
  await expect(page.getByText("Count in a pack")).toHaveCount(0);
});

test("change #43: instructors don't see finished classes to book into", async ({ page }) => {
  await staffLogin(page, "instructor@village.test");
  await page.goto("/staff/book");
  await expect(page.getByLabel("Session").locator("optgroup")).toHaveCount(0);
});

test("instructors: their sessions, no catalog, can't sell packs", async ({ page }) => {
  await staffLogin(page, "instructor@village.test");
  await expect(page.getByRole("link", { name: "Catalog" })).toHaveCount(0);
  await page.goto("/staff/today");
  await expect(page.getByRole("heading", { name: "my sessions" })).toBeVisible();
  await expect(page.locator(".sess-row").first()).toBeVisible();
  await page.goto("/staff/catalog");
  await expect(page.getByText("That page is for managers only.")).toBeVisible();
});

test("S2 staff page: a manager adds an instructor, who can then log in; switching them off stops that", async ({ page, browser }) => {
  await staffLogin(page, "manager@village.test");
  await page.getByRole("link", { name: "Staff" }).first().click();
  await expect(page.getByRole("heading", { name: "staff" })).toBeVisible();
  await expect(page.getByText("Phuong (you)")).toBeVisible();
  const email = `new${uid()}@village.test`;
  const add = page.locator("form", { has: page.getByRole("button", { name: "Add to staff" }) });
  await add.getByLabel("Name").fill("Linh");
  await add.getByLabel("Email (their login)").fill(email);
  await add.getByLabel("Can see").selectOption("all_customers");
  await add.getByRole("button", { name: "Add to staff" }).click();
  await expect(add.getByText(`Added. Linh logs in at the staff app with ${email}`)).toBeVisible();
  // The add form empties after a save (team check, 3 Nov), ready for the next person.
  await expect(add.getByLabel("Name")).toHaveValue("");
  await expect(add.getByLabel("Email (their login)")).toHaveValue("");
  await expect(add.getByLabel("Role")).toHaveValue("instructor");

  const linh = await (await browser.newContext()).newPage();
  await staffLogin(linh, email);
  await expect(linh.getByText("Signed in as Linh (Instructor)")).toBeAttached();

  await page.reload();
  const row = page.locator("form", { hasText: email });
  await expect(row.getByLabel("Can see")).toHaveValue("all_customers");
  await row.getByRole("button", { name: "Switch off access" }).click();
  await expect(row.getByText("Switched off")).toBeVisible();
  await linh.goto("/staff");
  await expect(linh).toHaveURL(/\/staff\/login\?not_staff=1/);

  // Your own row can't be switched off, and instructors can't open the page.
  await expect(page.locator("form", { hasText: "Phuong (you)" }).getByRole("button", { name: "Switch off access" })).toHaveCount(0);
});

test("M9 settings: a manager changes a messaging link and the booking site uses it straight away", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  await page.getByRole("link", { name: "Settings" }).first().click();
  await expect(page.getByRole("heading", { name: "settings" })).toBeVisible();
  const messenger = page.getByLabel("Messenger link");
  const before = await messenger.inputValue();
  await messenger.fill("http://m.me/not-secure");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Links must start with https://")).toBeVisible();
  await messenger.fill("https://m.me/village.test");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText(/^Saved\. The booking site uses the new settings/)).toBeVisible();
  await page.goto("/menu");
  await expect(page.getByRole("link", { name: "Messenger" })).toHaveAttribute("href", "https://m.me/village.test");
  // Put it back for the other tests.
  await page.goto("/staff/settings");
  await page.getByLabel("Messenger link").fill(before);
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText(/^Saved\./)).toBeVisible();
});

test("change #44: minimum sign-ups is a setting (2 to start)", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  await page.goto("/staff/settings");
  await expect(page.getByLabel("Minimum sign-ups for a class")).toHaveValue("2");
  await expect(page.getByText(/Nothing is cancelled automatically/)).toBeVisible();
});

test("change #63: Open Play's online closing time is a setting (30 minutes before the end to start)", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  await page.goto("/staff/settings");
  const field = page.getByLabel(/Open Play: online booking closes/);
  await expect(field).toHaveValue("30");
  await field.fill("45");
  await page.getByRole("button", { name: /^Save/ }).first().click();
  await page.goto("/staff/settings");
  await expect(page.getByLabel(/Open Play: online booking closes/)).toHaveValue("45");
  await page.getByLabel(/Open Play: online booking closes/).fill("30"); // put it back for the other tests
  await page.getByRole("button", { name: /^Save/ }).first().click();
  await page.goto("/staff/settings");
  await expect(page.getByLabel(/Open Play: online booking closes/)).toHaveValue("30");
});

test("instructors can't open settings", async ({ page }) => {
  await staffLogin(page, "instructor@village.test");
  await page.goto("/staff/settings");
  await expect(page).toHaveURL(/managers_only=1/);
});

test("M3 money report: a pack sold today shows in the month by method, and downloads as a spreadsheet", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  const name = `Report ${uid()}`;
  await page.goto("/staff/customers/new");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByText("Customer added.")).toBeVisible();
  await page.getByText("Sell a pack").click();
  await page.getByLabel("Pack", { exact: true }).selectOption({ index: 1 }); // the 10-class pack
  await page.getByLabel("Paid by").selectOption("cash");
  await page.getByRole("button", { name: "Sell and record payment" }).click();
  await expect(page.getByText(/Pack sold and payment recorded/)).toBeVisible();

  await page.getByRole("link", { name: "Reports" }).first().click();
  await expect(page.getByRole("heading", { name: /^money · / })).toBeVisible();
  await expect(page.locator(".report-tiles .card", { hasText: "Cash" })).not.toContainText(/^Cash0 ₫$/);
  await expect(page.locator(".report-table tfoot")).toBeVisible();
  await page.locator("details", { hasText: "₫" }).first().locator("summary").click();
  await expect(page.locator("details tr", { hasText: name })).toContainText("Packs: 10-class pack");

  const res = await page.request.get(await page.getByRole("link", { name: "Download (spreadsheet)" }).getAttribute("href") as string);
  expect(res.headers()["content-type"]).toContain("text/csv");
  const csv = await res.text();
  expect(csv).toContain("Date,Time,Amount (VND),Method,For,What,Customer,Recorded by,Note");
  expect(csv).toContain(`4000000,Cash,Packs,10-class pack,${name},Phuong`);
});

test("instructors can't see the money report", async ({ page }) => {
  await staffLogin(page, "instructor@village.test");
  await page.goto("/staff/reports");
  await expect(page).toHaveURL(/managers_only=1/);
  expect((await page.request.get("/staff/reports/export")).status()).toBe(403);
});

test("M1 closures: a manager closes a day, its sessions are cancelled and customers see it closed; reopening clears it", async ({ page, browser }) => {
  await staffLogin(page, "manager@village.test");
  await page.goto("/staff/settings");
  const day = new Date(Date.now() + 7 * 3600000 + 25 * 86400000).toISOString().slice(0, 10);
  const form = page.locator("form", { has: page.getByRole("button", { name: "Close the studio" }) });
  await form.getByLabel("From").fill(day);
  await form.getByLabel("Reason (customers see it)").fill("QA Holiday");
  page.once("dialog", (d) => d.accept());
  await form.getByRole("button", { name: "Close the studio" }).click();
  await expect(form.getByText(/^Closed\. \d+ sessions? cancelled/)).toBeVisible();
  await expect(form.getByLabel("Reason (customers see it)")).toHaveValue("");

  const customer = await (await browser.newContext()).newPage();
  await customer.goto(`/classes?date=${day}`);
  await expect(customer.getByText(/The studio is closed .*: QA Holiday/)).toBeVisible();

  await page.reload();
  const row = page.locator("#closures .row-between", { hasText: "QA Holiday" });
  await row.getByRole("button", { name: "Reopen" }).click();
  await expect(page.locator("#closures .row-between", { hasText: "QA Holiday" })).toHaveCount(0);
  await customer.reload();
  await expect(customer.getByText(/QA Holiday/)).toHaveCount(0);
});

test("S8: instructors subscribe to their own sessions from My sessions", async ({ page }) => {
  await staffLogin(page, "instructor@village.test");
  await page.goto("/staff/today");
  await page.getByRole("button", { name: "Add to my calendar" }).click();
  await expect(page.getByRole("link", { name: "Apple Calendar (iPhone, Mac)" })).toHaveAttribute("href", /\/api\/calendar\/[0-9a-f]{64}\.ics$/);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("managers reach Catalog, Reports, Staff and Settings through More; instructors have no More", async ({ page, browser }) => {
    await staffLogin(page, "manager@village.test");
    const tabs = page.getByRole("navigation", { name: "Staff sections" });
    await tabs.getByRole("link", { name: "More" }).click();
    for (const [label, heading] of [["Catalog", "catalog"], ["Reports", "reports"], ["Staff", "staff"], ["Settings", "settings"]]) {
      await page.goto("/staff/more");
      await page.getByRole("link", { name: new RegExp(`^${label}`) }).click();
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
      await expect(tabs.getByRole("link", { name: "More" })).toHaveAttribute("aria-current", "page");
    }
    const instructor = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    await staffLogin(instructor, "instructor@village.test");
    await expect(instructor.getByRole("navigation", { name: "Staff sections" }).getByRole("link", { name: "More" })).toHaveCount(0);
  });
});

test("staff app on the home screen (Jack, 7 Nov): its own name, icon and start page, and a card on phones", async ({ page, browser, request }) => {
  const manifest = await (await request.get("/staff/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ short_name: "Village Staff", start_url: "/staff", display: "standalone" });
  for (const icon of manifest.icons) expect((await request.get(icon.src)).status(), icon.src).toBe(200);
  await page.goto("/staff/login");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/staff/manifest.webmanifest");
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "Village Staff");
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", /\/staff\/apple-icon/);
  // The customer site keeps its own.
  await page.goto("/");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
  // On an Android phone, the dashboard offers it.
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36" })).newPage();
  await staffLogin(phone, "instructor@village.test");
  await phone.goto("/staff/today");
  await expect(phone.getByText("Keep the staff app on your phone")).toBeVisible();
});

test("instructors can't open the staff page", async ({ page }) => {
  await staffLogin(page, "instructor@village.test");
  await page.goto("/staff/team");
  await expect(page).toHaveURL(/managers_only=1/);
});

test("managers change prices in the catalog", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  await page.goto("/staff/catalog");
  const form = page.locator("form", { has: page.locator('input[name="name"][value="20-class pack"]') });
  await form.getByLabel("Price (VND)").fill("7200000");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByText("Saved. Price changes apply to new sales only.")).toBeVisible();
});

test("managers extend a customer's pack", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  await page.goto("/staff/customers/new");
  await page.getByLabel("Name").fill(`Extend Me ${uid()}`);
  await page.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await page.getByRole("button", { name: "Save customer" }).click();
  await page.getByText("Sell a pack").click();
  await page.getByLabel("Pack", { exact: true }).selectOption({ index: 1 });
  await page.getByRole("button", { name: "Sell and record payment" }).click();
  const row = page.locator("section", { has: page.getByRole("heading", { name: "packs" }) }).locator(".list-row", { hasText: "10-class pack" });
  const before = await row.locator(".muted.small").first().textContent();

  // An end date that isn't later is refused with a plain message.
  await row.getByText("Extend", { exact: true }).click();
  await row.getByLabel("New last day").fill("2020-01-01");
  await row.getByLabel("New last day").evaluate((el) => el.removeAttribute("min"));
  await row.getByLabel("Reason for extending").fill("Test");
  await row.getByRole("button", { name: "Extend pack" }).click();
  await expect(page.getByText("The new end date must be later than the pack's current end date.")).toBeVisible();

  // The suggested date (30 days later) works.
  const row2 = page.locator("section", { has: page.getByRole("heading", { name: "packs" }) }).locator(".list-row", { hasText: "10-class pack" });
  await row2.getByText("Extend", { exact: true }).click();
  await row2.getByLabel("Reason for extending").fill("Away for a month");
  await row2.getByRole("button", { name: "Extend pack" }).click();
  await expect(page.getByText("Pack extended.")).toBeVisible();
  await expect(row2.locator(".muted.small").first()).not.toHaveText(before!);
});

test("change #56: managers adjust a pack's credits with a reason; never below zero", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  await page.goto("/staff/customers/new");
  await page.getByLabel("Name", { exact: true }).fill(`Adjust ${uid()}`);
  await page.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByText("Customer added.")).toBeVisible();
  await page.getByText("Sell a pack").click();
  await pickPack(page, "10-class pack");
  await page.getByRole("button", { name: "Sell and record payment" }).click();
  await expect(page.getByText(/10 of 10 credits/)).toBeVisible();

  await page.getByText("Adjust credits").click();
  await page.getByLabel(/Add or take away credits/).selectOption("remove");
  await page.getByLabel("Number of credits").fill("2");
  await page.getByLabel("Reason for adjusting").fill("Two classes before the app");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Credits adjusted: 8 left on the pack.")).toBeVisible();
  await expect(page.getByText("Adjusted by a manager: Two classes before the app")).toBeVisible();

  await page.getByText("Adjust credits").click();
  await page.getByLabel(/Add or take away credits/).selectOption("remove");
  await page.getByLabel("Number of credits").fill("9");
  await page.getByLabel("Reason for adjusting").fill("Too many");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/doesn't have that many credits left/)).toBeVisible();
});

test("instructors don't see Extend", async ({ page }) => {
  await staffLogin(page, "instructor@village.test");
  await page.goto("/staff/customers");
  await expect(page.getByText("Extend", { exact: true })).toHaveCount(0);  await expect(page.getByText("Adjust credits")).toHaveCount(0);
  await expect(page.getByText("Add a pack bought before the app")).toHaveCount(0);
  await expect(page.getByText("Record payment", { exact: true })).toHaveCount(0);
});

test("book someone in: 'name, email' still finds the customer, and the greyed Book says why", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  const name = `Search Me ${uid()}`;
  await page.goto("/staff/customers/new");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByText("Customer added.")).toBeVisible();

  await page.goto("/staff/book");
  await expect(page.getByText("Choose a session and a customer to book.")).toBeVisible();
  await page.getByLabel("Customer: name, phone or email").fill(`nobody${uid()}`);
  await expect(page.getByText("No customer found.", { exact: false })).toBeVisible();
  await page.getByLabel("Customer: name, phone or email").fill(`${name}, someone${uid()}@example.com`);
  await page.getByRole("button", { name }).click();
  await expect(page.getByText("Choose a session to book.")).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 839 } });

  test("drag a session with a finger to move it", async ({ page }) => {
    await staffLogin(page, "manager@village.test");
    const d = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    await page.goto(`/staff/sessions/new?date=${d}`);
    const title = `Touch me ${uid()}`;
    await page.getByLabel("Title").fill(title);
    await page.getByLabel("Start").fill("07:00");
    await page.getByLabel("Length (minutes)").fill("30");
    await page.getByRole("button", { name: "Create" }).click();
    await page.goto(`/staff/calendar?view=day&date=${d}`);
    const block = page.locator(".staff-block", { hasText: title });
    await block.scrollIntoViewIfNeeded();
    const box = (await block.boundingBox())!;
    page.once("dialog", (dialog) => dialog.accept());
    // Real touch events (Playwright's touchscreen can only tap).
    const cdp = await page.context().newCDPSession(page);
    const x = box.x + 20, y = box.y + 8;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let i = 1; i <= 7; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + i * 4 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.locator(".staff-block", { hasText: title })).toContainText("7:30");
  });
});

test("edit a customer's details and children; deactivate stops bookings until reactivated (S21, S22)", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  const name = `Edit Me ${uid()}`;
  await page.goto("/staff/customers/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByText("Customer added.")).toBeVisible();

  await page.getByText("Edit details").click();
  await page.getByLabel("Name", { exact: true }).fill(`${name} Le`);
  await page.getByLabel("Email (their login)").fill(`edit${uid()}@example.com`);
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("Details saved.")).toBeVisible();
  await expect(page.getByRole("heading", { name: `${name} Le` })).toBeVisible();

  await page.getByText("+ Add a child").click();
  await page.getByLabel("Child's name").fill("Bao");
  await page.getByLabel("Month and year of birth").fill("2025-03");
  await page.getByRole("button", { name: "Add child" }).click();
  await expect(page.getByText("Child saved.")).toBeVisible();
  await expect(page.getByText("born Mar 2025")).toBeVisible();
  await page.getByText("Change", { exact: true }).click();
  await page.getByLabel("Name of Bao").fill("Bảo");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".list-row", { hasText: "Bảo" })).toBeVisible();
  await page.getByText("Change", { exact: true }).click();
  await page.getByRole("button", { name: "Remove Bảo" }).click();
  await expect(page.getByText("Child removed.")).toBeVisible();

  await page.getByRole("button", { name: "Deactivate customer" }).click();
  await expect(page.getByText(/Customer deactivated/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Book in" })).toHaveCount(0);
  await page.getByRole("button", { name: "Reactivate customer" }).click();
  await expect(page.getByRole("link", { name: "Book in" })).toBeVisible();
});

test("managers record a private hire payment (S14)", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  const d = new Date(Date.now() + 12 * 86400000).toISOString().slice(0, 10);
  await page.goto(`/staff/sessions/new?date=${d}`);
  await page.getByLabel("Session type").selectOption({ label: "Private hire" });
  await page.getByLabel("Title").fill(`Birthday ${uid()}`);
  await page.getByLabel("Start").fill("13:00");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByText(/Created 1 session/)).toBeVisible();
  await page.getByLabel("Amount paid (VND)").fill("1500000");
  await page.getByLabel("Payment method").selectOption("transfer");
  await page.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText("Payment recorded.")).toBeVisible();
  await expect(page.getByText("1,500,000 ₫ · TRANSFER")).toBeVisible();
});

test("team feedback 27 Oct, changed 13 Nov (#42): a child's birth month is optional, full customer list with credits, totals and extension history", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  const name = `Feedback ${uid()}`;
  await page.goto("/staff/customers/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await page.getByRole("button", { name: "+ Add a child" }).click();
  await page.getByLabel("Child 1 name").fill("Mi");
  await page.getByRole("button", { name: "Save customer" }).click(); // name only: saved (change #42)
  await expect(page.getByText("Customer added.")).toBeVisible();
  await expect(page.getByText("birth month not given")).toBeVisible();
  // Add it later on the profile.
  const kid = page.locator(".list-row", { hasText: "Mi" }).first();
  await kid.getByText("Change", { exact: true }).click();
  await kid.getByLabel(/Month and year of birth of Mi/).fill("2025-06");
  await kid.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("born Jun 2025")).toBeVisible();

  await page.getByText("Sell a pack").click();
  await page.getByLabel("Pack", { exact: true }).selectOption({ index: 1 });
  await page.getByRole("button", { name: "Sell and record payment" }).click();
  await expect(page.getByText("credits left in total")).toBeVisible();
  const row = page.locator("section", { has: page.getByRole("heading", { name: "packs" }) }).locator(".list-row").first();
  await row.getByText("Extend", { exact: true }).click();
  await row.getByLabel("Reason for extending").fill("Travelling");
  await row.getByRole("button", { name: "Extend pack" }).click();
  await expect(page.getByText(/Extended .* by Phuong: .* \(Travelling\)/)).toBeVisible();

  await page.goto("/staff/customers");
  await expect(page.getByText(/customers?, A–Z/)).toBeVisible();
  await expect(page.locator("tr", { hasText: name })).toContainText("10");
});

test("change #57: add a pack bought before the app: no payment, credits left, their unpaid booking moves onto it", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  await page.goto("/staff/customers/new");
  await page.getByLabel("Name", { exact: true }).fill(`Before App ${uid()}`);
  await page.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByText("Customer added.")).toBeVisible();
  const profile = page.url();
  await page.getByRole("link", { name: "Book in", exact: true }).click();
  const session = page.getByLabel("Session");
  await session.selectOption((await session.locator("option", { hasText: /Pilates Flow/ }).nth(4).getAttribute("value"))!);
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expect(page.getByText("Booked in.")).toBeVisible();

  await page.goto(profile);
  await page.getByText("Add a pack bought before the app").click();
  await page.getByLabel("Pack they bought").selectOption({ label: "10-class pack (10 classes)" });
  await page.getByLabel(/Valid from \(the day it started\)/).fill(new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10));
  await page.getByLabel("Credits left").fill("7");
  await page.getByRole("button", { name: "Add pack (no payment)" }).click();
  await expect(page.getByText(/Pack added, no payment recorded\. Pilates Flow \(.+\) is counted in it: 6 of 10 credits left/)).toBeVisible();
  await expect(page.getByText("Used before the app")).toBeVisible();
  const row = page.locator("section", { has: page.getByRole("heading", { name: "upcoming bookings" }) }).locator(".list-row").first();
  await expect(row).toContainText("1 credit · 10-class pack");
});

test("change #62: record the payment on a pack that was given first (Dakota's 750,000), in parts if needed", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  await page.goto("/staff/customers/new");
  await page.getByLabel("Name", { exact: true }).fill(`Pay Later ${uid()}`);
  await page.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByText("Customer added.")).toBeVisible();
  // The pack is given with no payment (as for a pack bought before the app).
  await page.getByText("Add a pack bought before the app").click();
  await page.getByLabel("Pack they bought").selectOption({ label: "Intro pack · 3 classes (3 classes)" });
  await page.getByLabel(/Valid from \(the day it started\)/).fill(new Date().toISOString().slice(0, 10));
  await page.getByLabel("Credits left").fill("3");
  await page.getByRole("button", { name: "Add pack (no payment)" }).click();
  await expect(page.getByText(/Pack added, no payment recorded/)).toBeVisible();
  await expect(page.getByText(/ · Paid /)).toHaveCount(0);

  const pack = page.locator(".list-row", { hasText: "Intro pack" }).first();
  await pack.locator("summary", { hasText: "Record payment" }).click();
  await pack.getByLabel(/Payment amount/).fill("500k");
  await pack.getByLabel(/Payment method/).selectOption("qr");
  await pack.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText("Payment recorded: 500,000 ₫.")).toBeVisible();
  await expect(page.getByText(/ · Paid 500,000 ₫/)).toBeVisible();

  await pack.locator("summary", { hasText: "Record payment" }).click();
  await pack.getByLabel(/Payment amount/).fill("250,000");
  await pack.getByLabel(/Payment method/).selectOption("cash");
  await pack.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText(/ · Paid 750,000 ₫/)).toBeVisible();

  // Nothing or nonsense is refused.
  await pack.locator("summary", { hasText: "Record payment" }).click();
  await pack.getByLabel(/Payment amount/).fill("abc");
  await pack.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText(/Enter the amount in VND/)).toBeVisible();
});

test("a one-class drop-in: Book in from the profile, then record a payment made before the day (change #14)", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  const name = `Drop In ${uid()}`;
  await page.goto("/staff/customers/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByText("Coming for one class? There's no pack to sell: tap Book in and pick the class. It's pay on the day (450,000 ₫)")).toBeVisible();
  await page.getByRole("link", { name: "Book in", exact: true }).click();
  const session = page.getByLabel("Session");
  await session.selectOption((await session.locator("option", { hasText: /Pilates Flow/ }).nth(4).getAttribute("value"))!);
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expect(page.getByText("Booked in.")).toBeVisible();
  const row = page.locator("section", { has: page.getByRole("heading", { name: "upcoming bookings" }) }).locator(".list-row").first();
  await expect(row).toContainText("Pay on the day · 450,000 ₫");
  await row.getByLabel(/Payment method/).selectOption("transfer");
  await row.getByRole("button", { name: "Record 450,000 ₫" }).click();
  await expect(page.locator("section", { has: page.getByRole("heading", { name: "upcoming bookings" }) }).locator(".list-row").first()).toContainText("Paid · 450,000 ₫");
});

test("team feedback 29 Oct: amounts like 500k, private hire balance, credits in search, cancel returns to the week", async ({ page }) => {
  await staffLogin(page, "manager@village.test");
  const d = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);
  await page.goto(`/staff/sessions/new?date=${d}`);
  await page.getByLabel("Session type").selectOption({ label: "Private hire" });
  await page.getByLabel("Title").fill(`Party ${uid()}`);
  await page.getByLabel("Start").fill("14:00");
  await page.getByRole("button", { name: "Create" }).click();
  await page.getByLabel("Agreed price (VND)").fill("500k");
  await page.getByRole("button", { name: "Save price" }).click();
  await expect(page.getByText("Agreed price saved.")).toBeVisible();
  await page.getByLabel("Amount paid (VND)").fill("-20");
  await page.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText(/Enter the amount in VND/)).toBeVisible();
  await page.getByLabel("Amount paid (VND)").fill("400k");
  await page.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText(/Agreed 500,000 ₫ · paid 400,000 ₫ · still to pay 100,000 ₫/)).toBeVisible();

  // Cancelling a session goes back to that session's week, not today.
  await page.getByText("Cancel session for everyone").click();
  await page.getByLabel("Reason").fill("Test");
  await page.getByRole("button", { name: "Cancel this session" }).click();
  await expect(page).toHaveURL(new RegExp(`date=${d}`));

  const name = `Credit Search ${uid()}`;
  await page.goto("/staff/customers/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Mobile number").fill(`09${uid().slice(-8)}`);
  await page.getByRole("button", { name: "Save customer" }).click();
  await page.getByText("Sell a pack").click();
  await page.getByLabel("Pack", { exact: true }).selectOption({ index: 2 });
  await page.getByRole("button", { name: "Sell and record payment" }).click();
  await page.goto(`/staff/customers?q=${encodeURIComponent(name)}`);
  await expect(page.locator("thead")).toContainText("Credits left");
  await expect(page.locator("tr", { hasText: name })).toContainText("20"); // the 20-class pack
});
