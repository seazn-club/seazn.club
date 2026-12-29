// Server logs to PostHog Logs (OTLP over HTTP).
//
// On only when POSTHOG_LOGS=on and a PostHog project token is set; the host is the one analytics already uses. When on, server/logger.ts sends each line here and
// sentry.server.config.ts stops forwarding pino to Sentry Logs. Comments elsewhere that say "Sentry Logs" for a pino line
// mean PostHog Logs while this is on. Unset POSTHOG_LOGS to go back.
//
// The line arrives as the JSON pino already wrote, so LOGGER_OPTIONS' redaction and `err` serializer have run. The two scrubs
// Sentry applies in `beforeSendLog` (device-link tokens, database echo fields) run here too.
import { SeverityNumber } from "@opentelemetry/api-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { posthogIngestHosts } from "@/lib/posthog-proxy.mjs";
import { scrubScoreTokens } from "@/lib/scrub-score-url";
import { stripDbEcho } from "@/lib/strip-db-echo";

export function posthogLogsConfig(): { url: string; token: string } | null {
  const token = process.env.POSTHOG_KEY ?? process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (process.env.POSTHOG_LOGS !== "on" || !token) return null;
  // Each NEXT_PUBLIC_ value is named here so the build inlines it.
  const host = process.env.POSTHOG_HOST ?? posthogIngestHosts({ NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST }).ingest;
  return { url: `${host.replace(/\/$/, "")}/i/v1/logs`, token };
}

/** pino's numeric levels. */
const SEVERITY: Record<number, [SeverityNumber, string]> = {
  10: [SeverityNumber.TRACE, "trace"],
  20: [SeverityNumber.DEBUG, "debug"],
  30: [SeverityNumber.INFO, "info"],
  40: [SeverityNumber.WARN, "warn"],
  50: [SeverityNumber.ERROR, "error"],
  60: [SeverityNumber.FATAL, "fatal"],
};

let provider: LoggerProvider | null = null;

export async function flushPosthogLogs(): Promise<void> {
  await provider?.forceFlush().catch(() => {});
}

/** A destination for `pino.multistream`, or null when PostHog logs are off. */
export function posthogLogStream(): { write(line: string): void } | null {
  const config = posthogLogsConfig();
  if (!config) return null;

  provider = new LoggerProvider({
    resource: resourceFromAttributes({
      "service.name": "web",
      "deployment.environment": process.env.ENV_NAME ?? "unknown",
    }),
    processors: [
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({ url: config.url, headers: { Authorization: `Bearer ${config.token}` } }),
        scheduledDelayMillis: 1000,
      }),
    ],
  });
  const logger = provider.getLogger("web");

  // No flush at shutdown: Next exits before one could finish, so up to a second of lines is lost on a restart. stdout keeps them.
  return {
    write(line: string) {
      try {
        const { level, time, msg, pid: _pid, ...attributes } = stripDbEcho(scrubScoreTokens(JSON.parse(line)));
        const [severityNumber, severityText] = SEVERITY[level as number] ?? SEVERITY[30]!;
        logger.emit({ timestamp: time, severityNumber, severityText, body: msg ?? "", attributes });
      } catch {
        // A log line must never fail the request that wrote it.
      }
    },
  };
}
