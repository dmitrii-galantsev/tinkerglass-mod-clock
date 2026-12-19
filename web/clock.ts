// Clock values and display helpers shared by the panel and the tests. The C program
// (src/clock_core.c) builds the payload from the same contract values.
import contract from "../contract.json" with { type: "json" };
import manifest from "../mod.json" with { type: "json" };

/** Manifest index of the hidden entry the panel launches (menu[1] in mod.json). */
export const PANEL_ENTRY = 1;
/** run/clock/result: in contract.json because the SDK's panelPaths has no run root yet. */
export const RESULT_PATH = contract.panel.result_path;
export const NTP_SERVER_DEFAULT = manifest.config.ntp_server.default;
/** How long the panel waits for one request: both DUSS calls can time out, after an NTP query. */
export const PANEL_WAIT_MS = contract.duss.timeout_ms * 2 + contract.ntp.timeout_ms + 5000;

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** Parse the key=value lines the program writes (the first occurrence of a key wins, as in its config). */
export function parseFields(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq);
    if (!(key in out)) out[key] = line.slice(eq + 1);
  }
  return out;
}

export const wholeHours = (minutes: number) => Math.trunc(minutes / 60) * 60;

export function formatOffset(minutes: number): string {
  if (!Number.isInteger(minutes)) throw new Error("offset is not an integer");
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  return `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

function formatOffsetLabel(minutes: number): string {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60), m = abs % 60;
  if (m) return `GMT${sign}${h}:${pad(m)}`;
  return `GMT${sign}${h}`;
}

function partsOf(epoch: number, offsetMinutes: number) {
  const d = new Date((epoch + offsetMinutes * 60) * 1000);
  return {
    year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
    hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(),
  };
}

function formatLocal(epoch: number, offsetMinutes: number): string {
  const p = partsOf(epoch, offsetMinutes);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

export function formatUtc(epoch: number): string {
  return formatLocal(epoch, 0);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function weekday(epoch: number, offsetMinutes: number): string {
  return WEEKDAYS[new Date((epoch + offsetMinutes * 60) * 1000).getUTCDay()] ?? "?";
}

/** "Wed 2026-12-16 13:59:20 GMT-6" */
export function describeTime(epoch: number, offsetMinutes: number): string {
  return `${weekday(epoch, offsetMinutes)} ${formatLocal(epoch, offsetMinutes)} ${formatOffsetLabel(offsetMinutes)}`;
}

export interface NtpServer {
  host: string;
  port: number;
}

/** HOST or HOST:PORT from the setting and --server. */
export function parseNtpServer(value: string, defaultPort = contract.ntp.port): NtpServer | null {
  const s = value.trim();
  if (!s || /[\s\x00-\x1f\x7f]/.test(s) || s.includes("=")) return null;
  if ((s.match(/:/g) ?? []).length > 1) return null; // IPv6 literals are not supported here
  const i = s.lastIndexOf(":");
  const host = i < 0 ? s : s.slice(0, i), portText = i < 0 ? undefined : s.slice(i + 1);
  if (!host || !/^[A-Za-z0-9.-]+$/.test(host)) return null;
  if (portText !== undefined && !/^[1-9]\d{0,4}$/.test(portText)) return null;
  const port = portText === undefined ? defaultPort : Number(portText);
  if (port < 1 || port > 65535) return null;
  return { host, port };
}

export function ntpServerError(value: string): string | null {
  if (!value.trim()) return "the NTP server is empty";
  if (parseNtpServer(value)) return null;
  return "the NTP server must be HOST or HOST:PORT (an IPv4 address or hostname)";
}
