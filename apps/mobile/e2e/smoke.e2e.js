describe("CueCommX mobile shell", () => {
  beforeAll(async () => {
    await device.launchApp({
      newInstance: true,
    });
  });

  it("shows the local server handoff shell", async () => {
    await expect(element(by.text("CueCommX"))).toBeVisible();
    await expect(element(by.id("server-url-input"))).toBeVisible();
    await expect(element(by.id("connect-button"))).toBeVisible();
  });
});
