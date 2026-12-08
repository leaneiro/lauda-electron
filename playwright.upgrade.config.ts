import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/// Keeping a published version's state for the upgrade test, not a test:
/// see e2e/upgrade.capture.ts. It stays out of the end-to-end run.
export default defineConfig({ ...base, testMatch: "**/*.capture.ts" });
