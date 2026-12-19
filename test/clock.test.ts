// Panel helpers and the manifest/contract the C program reads.
import assert from "node:assert/strict";
import { test } from "node:test";
import { validateManifest } from "../../../host/core/src/mod/manifest.ts";
import manifest from "../mod.json" with { type: "json" };
import contract from "../contract.json" with { type: "json" };
import {
  describeTime, formatOffset, formatUtc, NTP_SERVER_DEFAULT, PANEL_ENTRY, PANEL_WAIT_MS, ntpServerError,
  parseFields, parseNtpServer, wholeHours
} from "../web/clock.ts";

test("the manifest and contract agree with the panel and the C program", () => {
  const validated = validateManifest(manifest, "mods/clock/mod.json");
  assert.equal(validated.id, "clock");
  assert.equal(validated.web?.panel, "web/Panel.svelte");
  assert.equal(manifest.menu[PANEL_ENTRY].kind, "hidden");
  assert.equal(manifest.menu[PANEL_ENTRY].run, contract.clock.bin);
  assert.equal(manifest.config.ntp_server.default, NTP_SERVER_DEFAULT);
  assert.equal(contract.ntp.server_default, NTP_SERVER_DEFAULT);
  assert.equal(contract.clock.id, manifest.id);
  assert.equal(manifest.home?.status, contract.clock.home_file);
  assert.deepEqual(manifest.config, { ntp_server: { type: "string", label: "NTP server", default: "pool.ntp.org", live: true, help: manifest.config.ntp_server.help } });
  assert.ok(PANEL_WAIT_MS > contract.duss.timeout_ms * 2 + contract.ntp.timeout_ms, "the panel waits past both DUSS timeouts and the NTP one");
});

test("time text for the panel and configured offset", () => {
  assert.equal(describeTime(1797449919, -360), "Wed 2026-12-16 13:38:39 GMT-6");
  assert.equal(formatUtc(1797449919), "2026-12-16 19:38:39");
  assert.equal(formatOffset(-360), "-06:00");
  assert.equal(formatOffset(330), "+05:30");
  assert.equal(wholeHours(330), 300);
  assert.equal(wholeHours(-210), -180);
  assert.equal(wholeHours(60), 60);
});

test("key=value parsing and NTP server names", () => {
  assert.deepEqual(parseFields("a=1\r\nb=x=y\n\na=2\nnoequals\n"), { a: "1", b: "x=y" });
  assert.deepEqual(parseNtpServer("pool.ntp.org"), { host: "pool.ntp.org", port: 123 });
  assert.deepEqual(parseNtpServer("192.168.60.1:12345"), { host: "192.168.60.1", port: 12345 });
  assert.equal(parseNtpServer("a b"), null);
  assert.equal(parseNtpServer("host:0"), null);
  assert.equal(parseNtpServer("host:70000"), null);
  assert.equal(parseNtpServer("2001:db8::1"), null);
  assert.equal(ntpServerError(""), "the NTP server is empty");
  assert.match(ntpServerError("a b")!, /HOST or HOST:PORT/);
  assert.equal(ntpServerError("192.168.1.1"), null);
});
