import { expect, it, vi } from "vitest";
import { boot, choose, installRealPosthog, local, session, visit } from "./_real-posthog";

installRealPosthog();

it("rig: a client that is still at work when its test ends", async () => {
  visit("https://example.test/a");
  choose("accepted");
  const client = await boot();
  // Its answer to `/flags` is on its way, and is saved when it is there.
  client.autocapture!.onRemoteConfig({ autocapture_opt_out: false } as never);
  expect([...local.values()].join(), "anti-vacuity: the client saves here").toContain('"$autocapture_disabled_server_side":false');
});

it("writes nothing into the next test's browser", async () => {
  const writes = [vi.spyOn(local, "set"), vi.spyOn(session, "set")];
  await new Promise((done) => setTimeout(done, 100));
  for (const write of writes) expect(write).not.toHaveBeenCalled();
});
