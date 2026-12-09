import { randomUUID } from "node:crypto";
import {
  test,
  expect,
  createSpaceAndInvite,
  newTestAccount,
  registerAccount,
  seedAudioRecording,
  waitForProcessing,
} from "./fixtures";

async function completeCheckout(page: Parameters<typeof registerAccount>[0], product: string) {
  const response = await page.request.post("/api/stripe/checkout", { data: { product } });
  expect(response.status(), await response.text()).toBe(200);
  const { sessionId } = await response.json();
  expect((await page.request.patch(`/__checkout/${sessionId}`, {
    data: { payment_status: "paid" },
  })).status()).toBe(200);
  const verified = await page.request.get(`/api/stripe/checkout-session/${sessionId}`);
  expect(verified.status(), await verified.text()).toBe(200);
  return verified.json();
}

async function createAndWaitForRecording(page: Parameters<typeof registerAccount>[0], title: string) {
  const recording = await seedAudioRecording(page, title);
  await waitForProcessing(page, recording.id);
  return recording;
}

async function mediaStoreStats(page: Parameters<typeof registerAccount>[0]) {
  const response = await page.request.get("/__test/recording-media-stats");
  expect(response.status()).toBe(200);
  return response.json() as Promise<{ objectCount: number; uploadCount: number; deleteCount: number }>;
}

async function armQuotaPreflightBarrier(page: Parameters<typeof registerAccount>[0], ownerId: string) {
  const response = await page.request.post("/__test/recording-usage-barrier", {
    data: { ownerId, participants: 2 },
  });
  expect(response.status(), await response.text()).toBe(204);
}

async function createSpaceContribution(
  page: Parameters<typeof registerAccount>[0],
  spaceId: number,
  title: string,
) {
  const response = await page.request.post("/api/recordings", {
    data: {
      audioData: Buffer.from(`${title}-media`).toString("base64"),
      title,
      spaceId,
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  const recording = await response.json();
  await waitForProcessing(page, recording.id);
  return recording as { id: number; title: string };
}

async function setRecordingCreatedAt(
  page: Parameters<typeof registerAccount>[0],
  recordingId: number,
  createdAt: Date,
) {
  const response = await page.request.put(`/__test/recordings/${recordingId}/created-at`, {
    data: { createdAt: createdAt.toISOString() },
  });
  expect(response.status(), await response.text()).toBe(204);
}

async function setRecordingQuotaTime(
  page: Parameters<typeof registerAccount>[0],
  ownerId: string,
  now: Date,
) {
  const response = await page.request.put("/__test/recording-quota-time", {
    data: { ownerId, now: now.toISOString() },
  });
  expect(response.status(), await response.text()).toBe(204);
}

async function clearRecordingQuotaTime(page: Parameters<typeof registerAccount>[0], ownerId: string) {
  const response = await page.request.delete("/__test/recording-quota-time", { data: { ownerId } });
  expect(response.status(), await response.text()).toBe(204);
}

async function createGuestSpaceContribution(
  page: Parameters<typeof registerAccount>[0],
  spaceId: number,
  title: string,
) {
  const submissionId = randomUUID();
  const response = await page.request.post(`/api/spaces/${spaceId}/guest-recording`, {
    data: {
      audioData: Buffer.from(`${title}-media`).toString("base64"),
      title,
      submissionId,
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  return response.json() as Promise<{ id: number; title: string }>;
}

function currentHonoluluMonthWindow(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Pacific/Honolulu",
    year: "numeric",
    month: "numeric",
  }).formatToParts(now);
  const year = Number(parts.find(part => part.type === "year")?.value);
  const month = Number(parts.find(part => part.type === "month")?.value);
  return {
    year,
    month,
    start: new Date(Date.UTC(year, month - 1, 1, 10)),
    resetAt: new Date(Date.UTC(year, month, 1, 10)),
  };
}

test("users can change their reset timezone without browser detection overwriting it", async ({ page }) => {
  await page.addInitScript(() => {
    const originalResolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
    Object.defineProperty(Intl.DateTimeFormat.prototype, "resolvedOptions", {
      configurable: true,
      value: function(this: Intl.DateTimeFormat) {
        return { ...originalResolvedOptions.call(this), timeZone: "Pacific/Honolulu" };
      },
    });
  });
  await registerAccount(page, newTestAccount("recording-reset-timezone"));
  await page.goto("/profile");

  await expect.poll(async () => {
    const response = await page.request.get("/api/auth/user");
    return (await response.json()).savedTimeZone;
  }).toBe("Pacific/Honolulu");

  const availableZonesResponse = await page.request.get("/api/account/time-zones");
  expect(availableZonesResponse.status()).toBe(200);
  const { timeZones } = await availableZonesResponse.json();
  expect(timeZones).toContain("UTC");
  expect(timeZones).toContain("America/Los_Angeles");

  const before = await page.request.get("/api/subscription").then(response => response.json());
  const timezoneButton = page.getByTestId("button-recording-timezone");
  await expect(timezoneButton).toContainText("Honolulu");
  await timezoneButton.click();
  await page.getByRole("combobox", { name: "Search time zones" }).fill("Los Angeles");
  await page.getByTestId("timezone-option-America-Los-Angeles").click();

  await expect(timezoneButton).toContainText("Los Angeles (America/Los_Angeles)");
  await expect.poll(async () => {
    const response = await page.request.get("/api/subscription");
    return (await response.json()).timeZone;
  }).toBe("America/Los_Angeles");
  const after = await page.request.get("/api/subscription").then(response => response.json());
  expect(after.recordingResetAt).not.toBe(before.recordingResetAt);
  const expectedResetDate = new Date(after.recordingResetAt).toLocaleDateString("en-US", {
    timeZone: "America/Los_Angeles",
    dateStyle: "long",
  });
  await expect(page.getByTestId("text-recording-reset-date")).toContainText(expectedResetDate);
  const quotaUsage = await page.request.get("/api/recording-usage").then(response => response.json());
  expect(quotaUsage).toMatchObject({
    timeZone: "America/Los_Angeles",
    resetAt: after.recordingResetAt,
  });

  const automaticDetection = await page.request.put("/api/account/time-zone", {
    data: { timeZone: "Pacific/Honolulu", detected: true },
  });
  expect(automaticDetection.status()).toBe(200);
  expect(await automaticDetection.json()).toMatchObject({ timeZone: "America/Los_Angeles" });
  const invalidTimezone = await page.request.put("/api/account/time-zone", {
    data: { timeZone: "Invalid/Timezone" },
  });
  expect(invalidTimezone.status()).toBe(400);

  await page.reload();
  await expect(page.getByTestId("button-recording-timezone")).toContainText("Los Angeles (America/Los_Angeles)");
  const account = await page.request.get("/api/auth/user").then(response => response.json());
  expect(account).toMatchObject({
    savedTimeZone: "America/Los_Angeles",
    timeZone: "America/Los_Angeles",
  });
});

test("free accounts can create five recordings per local month but not a sixth", async ({ page }) => {
  await registerAccount(page, newTestAccount("free-recording-quota"));

  const initial = await page.request.get("/api/recording-usage").then(response => response.json());
  expect(initial).toMatchObject({ used: 0, limit: 5, remaining: 5, canRecord: true, isPremium: false });
  expect(initial.resetAt).toBeTruthy();

  for (let index = 1; index <= 5; index++) {
    await createAndWaitForRecording(page, `Free monthly recording ${index}`);
  }

  const usage = await page.request.get("/api/recording-usage").then(response => response.json());
  expect(usage).toMatchObject({ used: 5, limit: 5, remaining: 0, canRecord: false, isPremium: false });

  const sixth = await page.request.post("/api/recordings", {
    data: { audioData: Buffer.from("sixth-recording").toString("base64"), title: "Blocked sixth recording" },
  });
  expect(sixth.status()).toBe(429);
  expect(await sixth.json()).toMatchObject({
    code: "FREE_RECORDING_LIMIT_REACHED",
    used: 5,
    limit: 5,
    upgradeUrl: "/pricing",
  });
  await page.goto("/record");
  await expect(page.getByTestId("recording-usage-count")).toHaveText("5 of 5 recordings this month");
  await expect(page.getByTestId("recording-usage-panel")).toContainText(/resets on/i);
  await expect(page.getByTestId("button-record")).toBeDisabled();
  await expect(page.getByTestId("button-upload")).toBeDisabled();
  await expect(page.getByTestId("button-recording-limit-upgrade")).toBeVisible();
  const recordings = await page.request.get("/api/recordings").then(response => response.json());
  expect(recordings.my).toHaveLength(5);
});

test("simultaneous personal uploads at four recordings keep the cap and clean rejected media", async ({ page }) => {
  await registerAccount(page, newTestAccount("concurrent-personal-quota"));
  const setupRecordings = [];
  for (let index = 1; index <= 4; index++) {
    setupRecordings.push(await createAndWaitForRecording(page, `Personal quota setup ${index}`));
  }
  expect(await page.request.get("/api/recording-usage").then(response => response.json()))
    .toMatchObject({ used: 4, remaining: 1, canRecord: true });

  const ownerId = await page.request.get("/api/auth/user").then(response => response.json()).then(user => user.id);
  const mediaBefore = await mediaStoreStats(page);
  await armQuotaPreflightBarrier(page, ownerId);
  const payloads = ["concurrent-personal-one", "concurrent-personal-two"];
  const responses = await Promise.all(payloads.map((payload, index) => page.request.post("/api/recordings", {
    data: {
      audioData: Buffer.from(payload).toString("base64"),
      title: `Concurrent personal upload ${index + 1}`,
    },
  })));

  expect(responses.map(response => response.status()).sort((left, right) => left - right)).toEqual([201, 429]);
  const acceptedIndex = responses.findIndex(response => response.status() === 201);
  const accepted = await responses[acceptedIndex].json();
  const rejected = await responses[1 - acceptedIndex].json();
  expect(rejected).toMatchObject({ code: "FREE_RECORDING_LIMIT_REACHED", used: 5, limit: 5 });

  const mediaAfter = await mediaStoreStats(page);
  expect(mediaAfter.uploadCount - mediaBefore.uploadCount).toBe(2);
  expect(mediaAfter.deleteCount - mediaBefore.deleteCount).toBe(1);
  expect(mediaAfter.objectCount - mediaBefore.objectCount).toBe(1);

  await waitForProcessing(page, accepted.id);
  const acceptedMedia = await page.request.get(accepted.audioUrl);
  expect(acceptedMedia.status()).toBe(200);
  expect(await acceptedMedia.body()).toEqual(Buffer.from(payloads[acceptedIndex]));
  for (const recording of setupRecordings) {
    const media = await page.request.get(`/api/recordings/${recording.id}/media?kind=audio`);
    expect(media.status()).toBe(200);
  }
  const usage = await page.request.get("/api/recording-usage").then(response => response.json());
  expect(usage).toMatchObject({ used: 5, canRecord: false });
  const recordings = await page.request.get("/api/recordings").then(response => response.json());
  expect(recordings.my).toHaveLength(5);
});

test("simultaneous audio and video uploads share the free monthly recording cap", async ({ page }) => {
  await registerAccount(page, newTestAccount("concurrent-audio-video-quota"));
  for (let index = 1; index <= 4; index++) {
    await createAndWaitForRecording(page, `Audio-video quota setup ${index}`);
  }
  await completeCheckout(page, "video_upgrade");
  expect(await page.request.get("/api/recording-usage").then(response => response.json()))
    .toMatchObject({ used: 4, remaining: 1, canRecord: true, isPremium: false });

  const ownerId = await page.request.get("/api/auth/user").then(response => response.json()).then(user => user.id);
  const audioBytes = Buffer.from("concurrent-audio-at-the-free-limit");
  const videoBytes = Buffer.concat([
    Buffer.alloc(4),
    Buffer.from("ftyp"),
    Buffer.from("isom"),
    Buffer.from("concurrent-video-at-the-free-limit"),
  ]);
  const mediaBefore = await mediaStoreStats(page);
  await armQuotaPreflightBarrier(page, ownerId);
  const responses = await Promise.all([
    page.request.post("/api/recordings", {
      data: {
        audioData: audioBytes.toString("base64"),
        title: "Concurrent audio upload",
      },
    }),
    page.request.post("/api/recordings/video", {
      data: {
        videoData: videoBytes.toString("base64"),
        videoContentType: "video/mp4",
        title: "Concurrent video upload",
      },
    }),
  ]);

  expect(responses[0].status()).toBe(201);
  expect(responses[1].status()).toBe(429);
  const accepted = await responses[0].json();
  const rejected = await responses[1].json();
  expect(rejected).toMatchObject({ code: "FREE_RECORDING_LIMIT_REACHED", used: 5, limit: 5 });

  const mediaAfter = await mediaStoreStats(page);
  expect(mediaAfter.uploadCount - mediaBefore.uploadCount).toBe(2);
  expect(mediaAfter.deleteCount - mediaBefore.deleteCount).toBe(1);
  expect(mediaAfter.objectCount - mediaBefore.objectCount).toBe(1);

  await waitForProcessing(page, accepted.id);
  const playableMedia = await page.request.get(`/api/recordings/${accepted.id}/media?kind=audio`);
  expect(playableMedia.status()).toBe(200);
  expect(await playableMedia.body()).toEqual(audioBytes);

  const usage = await page.request.get("/api/recording-usage").then(response => response.json());
  expect(usage).toMatchObject({ used: 5, canRecord: false, isPremium: false });
  const recordings = await page.request.get("/api/recordings").then(response => response.json());
  expect(recordings.my).toHaveLength(5);
});

test("Space members and guests use the free Space owner's allowance", async ({ page, browser }) => {
  await registerAccount(page, newTestAccount("quota-space-owner"));
  const { space } = await createSpaceAndInvite(page);
  const memberInvite = await page.request.post(`/api/spaces/${space.id}/invites`, {
    data: { role: "contributor", daysValid: 1, guestName: "Quota Member" },
  }).then(response => response.json());

  const member = await browser.newPage();
  await registerAccount(member, newTestAccount("quota-space-member"));
  expect((await member.request.post(`/api/invite/${memberInvite.token}/join`)).status()).toBe(200);

  for (let index = 1; index <= 4; index++) {
    await createAndWaitForRecording(page, `Owner personal recording ${index}`);
  }
  const memberRecording = await member.request.post("/api/recordings", {
    data: {
      audioData: Buffer.from("member-recording").toString("base64"),
      title: "Member Space contribution",
      spaceId: space.id,
    },
  });
  expect(memberRecording.status(), await memberRecording.text()).toBe(201);
  const memberRecordingData = await memberRecording.json();
  await waitForProcessing(member, memberRecordingData.id);

  const usage = await page.request.get(`/api/recording-usage?spaceId=${space.id}`).then(response => response.json());
  expect(usage).toMatchObject({ used: 5, canRecord: false, quotaOwner: "space", canUpgrade: true });
  const memberUsage = await member.request.get(`/api/recording-usage?spaceId=${space.id}`).then(response => response.json());
  expect(memberUsage).toMatchObject({ used: 5, canRecord: false, quotaOwner: "space", canUpgrade: false });

  const guestInvite = await page.request.post(`/api/spaces/${space.id}/invites`, {
    data: { role: "contributor", daysValid: 1, guestName: "Quota Guest" },
  }).then(response => response.json());
  const guestPage = await browser.newPage({ permissions: ["microphone"] });
  await guestPage.goto(`/spaces/join?token=${guestInvite.token}`);
  await guestPage.getByTestId("input-guest-name").fill("Quota Guest");
  await guestPage.getByTestId("button-join-as-guest").click();
  await expect(guestPage).toHaveURL(new RegExp(`/spaces/${space.id}/guest-record$`));
  await guestPage.getByTestId("button-start-guest-recording").click();
  await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
  await guestPage.getByTestId("button-stop-guest-recording").click();
  await guestPage.getByTestId("input-guest-recording-title").fill("Blocked guest contribution");
  await guestPage.getByTestId("button-submit-guest-recording").click();
  await expect(guestPage.getByTestId("text-guest-recording-submit-error"))
    .toContainText(/Space owner.*5 recordings/i);
  await expect(guestPage.getByTestId("text-guest-recording-submit-error"))
    .toContainText(/resets on/i);

  await guestPage.close();
  await member.close();
});

test("Space quota uses the owner's month boundary for owner, member, and guest recordings", async ({ page, browser }) => {
  const ownerTimeZone = "Pacific/Honolulu";
  const memberTimeZone = "Pacific/Kiritimati";
  const { year, month, start, resetAt } = currentHonoluluMonthWindow();
  const previousMonthForOwner = new Date(start.getTime() - 5 * 60 * 60 * 1000);
  const currentMonthForOwner = new Date(start.getTime() + 5 * 60 * 60 * 1000);
  const localMonthKey = (date: Date, timeZone: string) => new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
  }).format(date);

  expect(localMonthKey(previousMonthForOwner, ownerTimeZone)).not.toBe(localMonthKey(previousMonthForOwner, memberTimeZone));
  expect(localMonthKey(previousMonthForOwner, memberTimeZone)).toBe(`${String(month).padStart(2, "0")}/${year}`);
  expect(localMonthKey(previousMonthForOwner, ownerTimeZone)).not.toBe(`${String(month).padStart(2, "0")}/${year}`);
  expect(localMonthKey(currentMonthForOwner, ownerTimeZone)).toBe(`${String(month).padStart(2, "0")}/${year}`);

  await registerAccount(page, newTestAccount("quota-space-timezone-owner"));
  const ownerTimezoneResponse = await page.request.put("/api/account/time-zone", {
    data: { timeZone: ownerTimeZone },
  });
  expect(ownerTimezoneResponse.status(), await ownerTimezoneResponse.text()).toBe(200);
  const { space } = await createSpaceAndInvite(page);

  const memberInvite = await page.request.post(`/api/spaces/${space.id}/invites`, {
    data: { role: "contributor", daysValid: 1, guestName: "Boundary Member" },
  }).then(response => response.json());
  const member = await browser.newPage();
  await registerAccount(member, newTestAccount("quota-space-timezone-member"));
  const memberTimezoneResponse = await member.request.put("/api/account/time-zone", {
    data: { timeZone: memberTimeZone },
  });
  expect(memberTimezoneResponse.status(), await memberTimezoneResponse.text()).toBe(200);
  expect((await member.request.post(`/api/invite/${memberInvite.token}/join`)).status()).toBe(200);

  const guestInvite = await page.request.post(`/api/spaces/${space.id}/invites`, {
    data: { role: "contributor", daysValid: 1, guestName: "Boundary Guest" },
  }).then(response => response.json());
  const guest = await browser.newPage();
  const guestSession = await guest.request.post(`/api/invite/${guestInvite.token}/guest-session`, {
    data: { guestName: "Boundary Guest" },
  });
  expect(guestSession.status(), await guestSession.text()).toBe(200);

  const excludedOwnerRecording = await createSpaceContribution(page, space.id, "Owner recording before owner month");
  await setRecordingCreatedAt(page, excludedOwnerRecording.id, previousMonthForOwner);
  const excludedMemberRecording = await createSpaceContribution(member, space.id, "Member recording before owner month");
  await setRecordingCreatedAt(page, excludedMemberRecording.id, previousMonthForOwner);
  const excludedGuestRecording = await createGuestSpaceContribution(guest, space.id, "Guest recording before owner month");
  await setRecordingCreatedAt(page, excludedGuestRecording.id, previousMonthForOwner);

  const ownerRecordings = await Promise.all([
    createSpaceContribution(page, space.id, "Owner recording in owner month one"),
    createSpaceContribution(page, space.id, "Owner recording in owner month two"),
  ]);
  const memberRecordings = await Promise.all([
    createSpaceContribution(member, space.id, "Member recording in owner month one"),
    createSpaceContribution(member, space.id, "Member recording in owner month two"),
  ]);
  for (const recording of [...ownerRecordings, ...memberRecordings]) {
    await setRecordingCreatedAt(page, recording.id, currentMonthForOwner);
  }

  const guestRecording = await createGuestSpaceContribution(guest, space.id, "Guest recording in owner month");
  await setRecordingCreatedAt(page, guestRecording.id, currentMonthForOwner);

  const expectedUsage = {
    used: 5,
    limit: 5,
    remaining: 0,
    canRecord: false,
    timeZone: ownerTimeZone,
    resetAt: resetAt.toISOString(),
    quotaOwner: "space",
    canUpgrade: true,
  };
  const ownerUsageResponse = await page.request.get(`/api/recording-usage?spaceId=${space.id}`);
  expect(ownerUsageResponse.status()).toBe(200);
  expect(await ownerUsageResponse.json()).toMatchObject(expectedUsage);
  const memberUsageResponse = await member.request.get(`/api/recording-usage?spaceId=${space.id}`);
  expect(memberUsageResponse.status()).toBe(200);
  expect(await memberUsageResponse.json()).toMatchObject({ ...expectedUsage, canUpgrade: false });

  const rejectedGuestRecording = await guest.request.post(`/api/spaces/${space.id}/guest-recording`, {
    data: {
      audioData: Buffer.from("guest-recording-over-limit").toString("base64"),
      title: "Guest recording over limit",
      submissionId: randomUUID(),
    },
  });
  expect(rejectedGuestRecording.status()).toBe(429);
  const guestLimit = await rejectedGuestRecording.json();
  expect(guestLimit).toMatchObject({
    code: "FREE_RECORDING_LIMIT_REACHED",
    used: 5,
    limit: 5,
    resetAt: resetAt.toISOString(),
  });
  expect(guestLimit.message).toContain("Space owner");
  expect(guestLimit.message).toContain(new Intl.DateTimeFormat("en-US", {
    timeZone: ownerTimeZone,
    dateStyle: "long",
  }).format(resetAt));

  await guest.close();
  await member.close();
});

test("Space quota uses the owner's DST month boundary and reset instant", async ({ page, browser }) => {
  const ownerTimeZone = "America/New_York";
  const memberTimeZone = "Pacific/Kiritimati";
  const quotaNow = new Date("2025-04-01T03:30:00.000Z");
  const previousOwnerMonth = new Date("2025-03-01T04:30:00.000Z");
  const currentOwnerMonth = new Date("2025-04-01T03:30:00.000Z");
  const afterOwnerReset = new Date("2025-04-01T04:30:00.000Z");
  const resetAt = new Date("2025-04-01T04:00:00.000Z");
  const localMonthKey = (date: Date, timeZone: string) => new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
  }).format(date);

  expect(localMonthKey(quotaNow, ownerTimeZone)).toBe("03/2025");
  expect(localMonthKey(quotaNow, "UTC")).toBe("04/2025");
  expect(localMonthKey(previousOwnerMonth, ownerTimeZone)).toBe("02/2025");
  expect(localMonthKey(currentOwnerMonth, ownerTimeZone)).toBe("03/2025");
  expect(localMonthKey(afterOwnerReset, ownerTimeZone)).toBe("04/2025");
  expect(resetAt.toISOString()).toBe("2025-04-01T04:00:00.000Z");

  await registerAccount(page, newTestAccount("quota-space-dst-owner"));
  const ownerId = await page.request.get("/api/auth/user").then(response => response.json()).then(user => user.id);
  const ownerTimezoneResponse = await page.request.put("/api/account/time-zone", {
    data: { timeZone: ownerTimeZone },
  });
  expect(ownerTimezoneResponse.status(), await ownerTimezoneResponse.text()).toBe(200);
  const { space } = await createSpaceAndInvite(page);

  const memberInvite = await page.request.post(`/api/spaces/${space.id}/invites`, {
    data: { role: "contributor", daysValid: 1, guestName: "DST Boundary Member" },
  }).then(response => response.json());
  const member = await browser.newPage();
  await registerAccount(member, newTestAccount("quota-space-dst-member"));
  const memberTimezoneResponse = await member.request.put("/api/account/time-zone", {
    data: { timeZone: memberTimeZone },
  });
  expect(memberTimezoneResponse.status(), await memberTimezoneResponse.text()).toBe(200);
  expect((await member.request.post(`/api/invite/${memberInvite.token}/join`)).status()).toBe(200);

  const guestInvite = await page.request.post(`/api/spaces/${space.id}/invites`, {
    data: { role: "contributor", daysValid: 1, guestName: "DST Boundary Guest" },
  }).then(response => response.json());
  const guest = await browser.newPage();
  const guestSession = await guest.request.post(`/api/invite/${guestInvite.token}/guest-session`, {
    data: { guestName: "DST Boundary Guest" },
  });
  expect(guestSession.status(), await guestSession.text()).toBe(200);

  await setRecordingQuotaTime(page, ownerId, quotaNow);
  const excludedOwnerRecording = await createSpaceContribution(page, space.id, "DST owner before local month");
  await setRecordingCreatedAt(page, excludedOwnerRecording.id, previousOwnerMonth);
  const excludedMemberRecording = await createSpaceContribution(member, space.id, "DST member before local month");
  await setRecordingCreatedAt(page, excludedMemberRecording.id, previousOwnerMonth);
  const excludedGuestRecording = await createGuestSpaceContribution(guest, space.id, "DST guest before local month");
  await setRecordingCreatedAt(page, excludedGuestRecording.id, previousOwnerMonth);

  const afterResetRecording = await createSpaceContribution(page, space.id, "DST owner after local reset");
  await setRecordingCreatedAt(page, afterResetRecording.id, afterOwnerReset);

  const ownerRecordings = await Promise.all([
    createSpaceContribution(page, space.id, "DST owner recording one"),
    createSpaceContribution(page, space.id, "DST owner recording two"),
  ]);
  const memberRecordings = await Promise.all([
    createSpaceContribution(member, space.id, "DST member recording one"),
    createSpaceContribution(member, space.id, "DST member recording two"),
  ]);
  for (const recording of [...ownerRecordings, ...memberRecordings]) {
    await setRecordingCreatedAt(page, recording.id, currentOwnerMonth);
  }
  const guestRecording = await createGuestSpaceContribution(guest, space.id, "DST guest recording in local month");
  await setRecordingCreatedAt(page, guestRecording.id, currentOwnerMonth);

  const expectedUsage = {
    used: 5,
    limit: 5,
    remaining: 0,
    canRecord: false,
    timeZone: ownerTimeZone,
    resetAt: resetAt.toISOString(),
    quotaOwner: "space",
    canUpgrade: true,
  };
  const ownerUsageResponse = await page.request.get(`/api/recording-usage?spaceId=${space.id}`);
  expect(ownerUsageResponse.status()).toBe(200);
  expect(await ownerUsageResponse.json()).toMatchObject(expectedUsage);
  const memberUsageResponse = await member.request.get(`/api/recording-usage?spaceId=${space.id}`);
  expect(memberUsageResponse.status()).toBe(200);
  expect(await memberUsageResponse.json()).toMatchObject({ ...expectedUsage, canUpgrade: false });

  const rejectedGuestRecording = await guest.request.post(`/api/spaces/${space.id}/guest-recording`, {
    data: {
      audioData: Buffer.from("dst-guest-recording-over-limit").toString("base64"),
      title: "DST guest recording over limit",
      submissionId: randomUUID(),
    },
  });
  expect(rejectedGuestRecording.status()).toBe(429);
  const guestLimit = await rejectedGuestRecording.json();
  expect(guestLimit).toMatchObject({
    code: "FREE_RECORDING_LIMIT_REACHED",
    used: 5,
    limit: 5,
    resetAt: resetAt.toISOString(),
  });
  expect(guestLimit.message).toContain("Space owner");
  expect(guestLimit.message).toContain(new Intl.DateTimeFormat("en-US", {
    timeZone: ownerTimeZone,
    dateStyle: "long",
  }).format(resetAt));

  await clearRecordingQuotaTime(page, ownerId);
  await guest.close();
  await member.close();
});

test("simultaneous Space member uploads share the owner's cap and clean rejected media", async ({ page, browser }) => {
  await registerAccount(page, newTestAccount("concurrent-space-owner"));
  const { space } = await createSpaceAndInvite(page);

  const members = [];
  for (let index = 1; index <= 2; index++) {
    const invite = await page.request.post(`/api/spaces/${space.id}/invites`, {
      data: { role: "contributor", daysValid: 1, guestName: `Concurrent member ${index}` },
    }).then(response => response.json());
    const memberPage = await browser.newPage();
    await registerAccount(memberPage, newTestAccount(`concurrent-space-member-${index}`));
    const joinResponse = await memberPage.request.post(`/api/invite/${invite.token}/join`);
    expect(joinResponse.status(), await joinResponse.text()).toBe(200);
    members.push(memberPage);
  }

  const setupRecordings = [];
  for (let index = 1; index <= 4; index++) {
    setupRecordings.push(await createAndWaitForRecording(page, `Space owner quota setup ${index}`));
  }
  expect(await page.request.get(`/api/recording-usage?spaceId=${space.id}`).then(response => response.json()))
    .toMatchObject({ used: 4, remaining: 1, canRecord: true, quotaOwner: "space" });

  const ownerId = await page.request.get("/api/auth/user").then(response => response.json()).then(user => user.id);
  const mediaBefore = await mediaStoreStats(page);
  await armQuotaPreflightBarrier(page, ownerId);
  const payloads = ["concurrent-space-member-one", "concurrent-space-member-two"];
  const responses = await Promise.all(members.map((member, index) => member.request.post("/api/recordings", {
    data: {
      audioData: Buffer.from(payloads[index]).toString("base64"),
      title: `Concurrent Space upload ${index + 1}`,
      spaceId: space.id,
    },
  })));

  expect(responses.map(response => response.status()).sort((left, right) => left - right)).toEqual([201, 429]);
  const acceptedIndex = responses.findIndex(response => response.status() === 201);
  const accepted = await responses[acceptedIndex].json();
  const rejected = await responses[1 - acceptedIndex].json();
  expect(rejected).toMatchObject({ code: "FREE_RECORDING_LIMIT_REACHED", used: 5, limit: 5 });
  expect(accepted.spaceId).toBe(space.id);

  const mediaAfter = await mediaStoreStats(page);
  expect(mediaAfter.uploadCount - mediaBefore.uploadCount).toBe(2);
  expect(mediaAfter.deleteCount - mediaBefore.deleteCount).toBe(1);
  expect(mediaAfter.objectCount - mediaBefore.objectCount).toBe(1);

  const acceptedMember = members[acceptedIndex];
  await waitForProcessing(acceptedMember, accepted.id);
  const acceptedMedia = await acceptedMember.request.get(accepted.audioUrl);
  expect(acceptedMedia.status()).toBe(200);
  expect(await acceptedMedia.body()).toEqual(Buffer.from(payloads[acceptedIndex]));
  for (const recording of setupRecordings) {
    const media = await page.request.get(`/api/recordings/${recording.id}/media?kind=audio`);
    expect(media.status()).toBe(200);
  }
  const ownerReadableSpaceMedia = await page.request.get(accepted.audioUrl);
  expect(ownerReadableSpaceMedia.status()).toBe(200);
  expect(await ownerReadableSpaceMedia.body()).toEqual(Buffer.from(payloads[acceptedIndex]));
  const usage = await page.request.get(`/api/recording-usage?spaceId=${space.id}`).then(response => response.json());
  expect(usage).toMatchObject({ used: 5, canRecord: false, quotaOwner: "space" });
  for (const member of members) await member.close();
});

test("simultaneous Space guest submissions share the owner's cap and clean rejected media", async ({ page, browser }) => {
  await registerAccount(page, newTestAccount("concurrent-space-guest-owner"));
  const { space, invite: guestInvite } = await createSpaceAndInvite(page);
  const memberInvite = await page.request.post(`/api/spaces/${space.id}/invites`, {
    data: { role: "contributor", daysValid: 1, guestName: "Guest race member" },
  }).then(response => response.json());
  const member = await browser.newPage();
  await registerAccount(member, newTestAccount("concurrent-space-guest-member"));
  const joinResponse = await member.request.post(`/api/invite/${memberInvite.token}/join`);
  expect(joinResponse.status(), await joinResponse.text()).toBe(200);

  for (let index = 1; index <= 4; index++) {
    await createAndWaitForRecording(page, `Space guest quota setup ${index}`);
  }
  expect(await page.request.get(`/api/recording-usage?spaceId=${space.id}`).then(response => response.json()))
    .toMatchObject({ used: 4, remaining: 1, canRecord: true, quotaOwner: "space" });

  const guests = await Promise.all([1, 2].map(async index => {
    const guest = await browser.newPage();
    const sessionResponse = await guest.request.post(`/api/invite/${guestInvite.token}/guest-session`, {
      data: { guestName: `Concurrent guest ${index}` },
    });
    expect(sessionResponse.status(), await sessionResponse.text()).toBe(200);
    return {
      page: guest,
      title: `Concurrent guest upload ${index}`,
      payload: `concurrent-space-guest-${index}`,
      submissionId: randomUUID(),
    };
  }));
  const ownerId = await page.request.get("/api/auth/user").then(response => response.json()).then(user => user.id);
  const mediaBefore = await mediaStoreStats(page);
  await armQuotaPreflightBarrier(page, ownerId);
  const responses = await Promise.all(guests.map(guest => guest.page.request.post(
    `/api/spaces/${space.id}/guest-recording`,
    {
      data: {
        audioData: Buffer.from(guest.payload).toString("base64"),
        title: guest.title,
        submissionId: guest.submissionId,
      },
    },
  )));

  expect(responses.map(response => response.status()).sort((left, right) => left - right)).toEqual([201, 429]);
  const acceptedIndex = responses.findIndex(response => response.status() === 201);
  const accepted = await responses[acceptedIndex].json();
  const rejected = await responses[1 - acceptedIndex].json();
  expect(rejected).toMatchObject({ code: "FREE_RECORDING_LIMIT_REACHED", used: 5, limit: 5 });
  expect(accepted.spaceId).toBe(space.id);

  const mediaAfter = await mediaStoreStats(page);
  expect(mediaAfter.uploadCount - mediaBefore.uploadCount).toBe(2);
  expect(mediaAfter.deleteCount - mediaBefore.deleteCount).toBe(1);
  expect(mediaAfter.objectCount - mediaBefore.objectCount).toBe(1);

  const acceptedGuest = guests[acceptedIndex];
  await expect.poll(async () => {
    const statusResponse = await acceptedGuest.page.request.get(
      `/api/spaces/${space.id}/guest-recording/${acceptedGuest.submissionId}/status`,
    );
    expect(statusResponse.status()).toBe(200);
    return (await statusResponse.json()).status;
  }).toBe("ready");

  const spaceRecordingsResponse = await page.request.get(`/api/spaces/${space.id}/recordings`);
  expect(spaceRecordingsResponse.status()).toBe(200);
  const spaceRecordings = await spaceRecordingsResponse.json();
  expect(spaceRecordings).toHaveLength(1);
  expect(spaceRecordings[0]).toMatchObject({ id: accepted.id, spaceId: space.id });

  const mediaPath = `/api/spaces/${space.id}/recordings/${accepted.id}/media?kind=audio`;
  const ownerMedia = await page.request.get(mediaPath);
  expect(ownerMedia.status()).toBe(200);
  expect(await ownerMedia.body()).toEqual(Buffer.from(acceptedGuest.payload));
  const memberMedia = await member.request.get(mediaPath);
  expect(memberMedia.status()).toBe(200);
  expect(await memberMedia.body()).toEqual(Buffer.from(acceptedGuest.payload));

  const usage = await page.request.get(`/api/recording-usage?spaceId=${space.id}`).then(response => response.json());
  expect(usage).toMatchObject({ used: 5, canRecord: false, quotaOwner: "space" });
  await Promise.all([...guests.map(guest => guest.page.close()), member.close()]);
});

for (const product of ["premium_monthly", "premium_annual"]) {
  test(`${product} keeps recording unlimited`, async ({ page }) => {
    await registerAccount(page, newTestAccount(`quota-${product}`));
    await completeCheckout(page, product);
    for (let index = 1; index <= 6; index++) {
      await createAndWaitForRecording(page, `${product} recording ${index}`);
    }
    const usage = await page.request.get("/api/recording-usage").then(response => response.json());
    expect(usage).toMatchObject({ used: 6, canRecord: true, isPremium: true, remaining: "unlimited" });
  });
}

test("gift redemption keeps the recipient's recording allowance unlimited", async ({ page, browser }) => {
  await registerAccount(page, newTestAccount("quota-gift-purchaser"));
  const gift = await completeCheckout(page, "gift_1_month");
  expect(gift.giftCode).toMatch(/^[A-F0-9]{12}$/);

  const recipient = await browser.newPage();
  await registerAccount(recipient, newTestAccount("quota-gift-recipient"));
  const redemption = await recipient.request.post("/api/gifts/redeem", { data: { code: gift.giftCode } });
  expect(redemption.status(), await redemption.text()).toBe(200);
  for (let index = 1; index <= 6; index++) {
    await createAndWaitForRecording(recipient, `Gift Premium recording ${index}`);
  }
  const usage = await recipient.request.get("/api/recording-usage").then(response => response.json());
  expect(usage).toMatchObject({ used: 6, canRecord: true, isPremium: true, remaining: "unlimited" });
  await recipient.close();
});

test("a free user with the video add-on is still capped at five total recordings", async ({ page }) => {
  await registerAccount(page, newTestAccount("quota-video-add-on"));
  for (let index = 1; index <= 4; index++) {
    await createAndWaitForRecording(page, `Video add-on audio ${index}`);
  }
  await completeCheckout(page, "video_upgrade");

  const videoBytes = Buffer.concat([Buffer.alloc(4), Buffer.from("ftyp"), Buffer.from("isom"), Buffer.from("video")]);
  const createVideo = () => page.request.post("/api/recordings/video", {
    data: { videoData: videoBytes.toString("base64"), videoContentType: "video/mp4", title: "Quota video" },
  });
  const createdVideo = await createVideo();
  expect(createdVideo.status(), await createdVideo.text()).toBe(201);
  const video = await createdVideo.json();
  await waitForProcessing(page, video.id);
  const blocked = await createVideo();
  expect(blocked.status()).toBe(429);
  expect(await blocked.json()).toMatchObject({ code: "FREE_RECORDING_LIMIT_REACHED", used: 5 });
});
