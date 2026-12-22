import posthog from "posthog-js";
import { analyticsConsented } from "@/lib/consent";

/**
 * Let PostHog ask for feature flags only while the visitor's analytics consent stands. Opting out does not: the SDK still POSTs
 * `/flags` with the visitor's id, their device's and their time zone, at boot, on identify() and group(), and every five minutes.
 *
 * `advanced_disable_flags` is the one option its last step before the request obeys, so it also stops a request already queued
 * at a withdrawal (`advanced_disable_feature_flags` lets that one out). Set it through here, never in `posthog.init()`: there it
 * also keeps the SDK from loading the project's own settings, which session replay and surveys wait for, and no later
 * `set_config` undoes it (posthog-core.js `_shouldDisableFlags`). The SDK asks on a timer, so nothing leaves between `init()` and
 * this call.
 *
 * Runs at boot, at every choice and when another tab withdraws; without a change it does nothing. An Accept asks at once, and
 * the SDK's `onFeatureFlags` subscribers hear the answer.
 */
export function syncFlags(): void {
  try {
    const off = !analyticsConsented();
    if (!posthog.__loaded || posthog.config.advanced_disable_flags === off) return;
    posthog.set_config({ advanced_disable_flags: off });
    if (!off) posthog.reloadFeatureFlags();
  } catch {
    // Analytics must never break the app.
  }
}
