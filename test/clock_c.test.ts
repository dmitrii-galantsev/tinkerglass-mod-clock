// C tests for mods/clock: the core (payload, duss_shell output, NTP against a local UDP server) and
// the full program against a fake duss_shell.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { linuxC } from "../../../host/testing.ts";
import { tmpDir } from "../../../host/leftovers.ts";

const { before, test } = linuxC;

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, "../src");
const SDK = resolve(HERE, "../../../device/sdk");
const GEN = resolve(HERE, "../gen");
const TMP = tmpDir("clock-");
const CORE = join(TMP, "core-test");
const BIN = join(TMP, "clock");

before(() => {
  const flags = ["-O1", "-Wall", "-Wextra", "-Werror", "-std=gnu11", "-DTG_CLOCK_HOST_TEST", "-I", SDK, "-I", GEN, "-I", SRC];
  execFileSync("cc", [...flags, "-pthread", "-o", CORE, join(HERE, "clock_test.c"), join(SRC, "clock_core.c")]);
  execFileSync("cc", [...flags, "-o", BIN, join(SRC, "clock_core.c"), join(SRC, "clock_main.c")]);
});

test("core: payload, formatting, duss_shell response parsing and NTP", () => {
  const out = execFileSync(CORE, { timeout: 15000 }).toString().trim().split("\n");
  assert.deepEqual(out.slice(0, 8), [
    "payload1=ea070c100d262798fe",
    "payload2000=d00701010000000000",
    "payload_bad_year=1",
    "payload_bad_offset=1",
    "whole_hours=300,-180",
    "local=2026-12-16 13:38:39",
    "labels=GMT-6,GMT+5:30",
    "duss_ok=1",
  ]);
  assert.match(out[8], /^duss_result_error=1,.*result 1/);
  assert.deepEqual(out.slice(9), [
    "duss_failed_count=1",
    "duss_no_route=1",
    "duss_wrong_len=1",
    "duss_no_len=1",
    "ntp=1797449919,2",
    "ntp_bad_server=1,the NTP server contains a space or control character",
    "ntp_era1=2208988800,2",
  ]);
});

const fields = (text: string) => Object.fromEntries(text.trim().split("\n").map((l) => {
  const i = l.indexOf("=");
  return [l.slice(0, i), l.slice(i + 1)];
}));

function runBin(env: NodeJS.ProcessEnv, args: string[], status = 0) {
  const r = spawnSync(BIN, args, { env: { ...env, TZ: "UTC" }, encoding: "utf8", timeout: 15000 });
  assert.equal(r.status, status, r.stderr);
  return { raw: r.stdout, fields: fields(r.stdout) };
}

test("program: status, set through a fake duss_shell, failure, and the result/home files", () => {
  const root = join(TMP, "run1");
  const run = join(root, "run"), tmp = join(root, "tmp");
  mkdirSync(run, { recursive: true });
  mkdirSync(tmp, { recursive: true });
  const log = join(root, "argv.log"), fake = join(root, "duss_shell"), conf = join(root, "duss.conf");
  writeFileSync(fake, `#!/bin/sh
printf '%s\\n' "$*" >> "$TG_TEST_LOG"
if [ "$1" = "config" ]; then
  printf '0x0 0x0 0xe03 test diag\\n' > "$TG_CLOCK_DUSS_CONFIG"
  touch "$TG_CLOCK_DUSS_TMP/dji_mb_ctrl_test.flock"
  exit 0
fi
case "$*" in
  *data=0xd00701010000000000*) printf 'resp_msg: peer_host 0x1c01, resp_len 1, resp_data:\\n01 \\nfailed count: 0/1 v3_flag:0 \\n';;
  *) printf 'resp_msg: peer_host 0x1c01, resp_len 1, resp_data:\\n00 \\nfailed count: 0/1 v3_flag:0 \\n';;
esac
`, { mode: 0o755 });
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, TZ: "UTC", TG_RUN_DIR: run, TG_CONFIG_FILE: join(root, "clock.conf"),
    TG_CLOCK_DUSS_SHELL: fake, TG_CLOCK_DUSS_CONFIG: conf, TG_CLOCK_DUSS_TMP: tmp, TG_TEST_LOG: log,
    TG_CLOCK_TEST_NOW: "1797449919",
  };

  const status = runBin(env, ["status", "--id=s1"]);
  assert.equal(status.fields.id, "s1");
  assert.equal(status.fields.action, "status");
  assert.equal(status.fields.ok, "1");
  assert.equal(status.fields.offset_minutes, "0");
  assert.equal(status.fields.ntp_server, "pool.ntp.org");
  assert.match(readFileSync(join(run, "result"), "utf8"), /^id=s1\nstate=done\naction=status\nok=1\n/);
  assert.match(readFileSync(join(run, "ready"), "utf8"), /^\d+\n$/);

  const set = runBin(env, ["set", "--epoch=1797449919", "--offset=-360", "--id=s2"]);
  assert.equal(set.fields.ok, "1");
  assert.equal(set.fields.action, "set");
  assert.equal(set.fields.epoch, "1797449919");
  assert.equal(set.fields.offset_minutes, "-360");
  assert.equal(readFileSync(log, "utf8").trim().split("\n").length, 2);
  const calls = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(calls[0], "config 0 0 0x0e03 test diag");
  assert.equal(calls[1], "0x0 msg_send host_id=0x1c01 cmd_set=0x0 cmd_id=0x4a data=0xea070c100d262798fe");
  assert.equal(existsSync(conf), false, "the temporary duss_shell config is removed");
  assert.equal(existsSync(join(tmp, "dji_mb_ctrl_test.flock")), false, "the flock file is removed");
  const home = readFileSync(join(run, "home"), "utf8");
  assert.match(home, /^tone=green\nvalue=Clock set\ndetail=2026-12-16 13:38:39 GMT-6\nshort=Synced\n/);

  const failed = runBin(env, ["set", "--epoch=946684800", "--offset=0"], 1);
  assert.equal(failed.fields.ok, "0");
  assert.match(failed.fields.error, /result 1/);
  assert.match(readFileSync(join(run, "home"), "utf8"), /^tone=red\nvalue=Failed\ndetail=.*result 1.*\nshort=Error\n/);

  writeFileSync(join(root, "bad-ntp.conf"), "ntp_server=bad host\n");
  const badNtp = runBin({ ...env, TG_CONFIG_FILE: join(root, "bad-ntp.conf") }, ["ntp"], 1);
  assert.equal(badNtp.fields.ok, "0");
  assert.match(badNtp.fields.error, /space or control/);
  assert.equal(readFileSync(log, "utf8").trim().split("\n").length, 4, "a refused NTP server never reaches duss_shell");
});

test("program: restores an existing duss_shell config on success and failure, and reports a missing shell", () => {
  const root = join(TMP, "restore");
  const run = join(root, "run"), tmp = join(root, "tmp");
  mkdirSync(run, { recursive: true });
  mkdirSync(tmp, { recursive: true });
  const fake = join(root, "duss_shell"), conf = join(root, "duss.conf");
  writeFileSync(fake, `#!/bin/sh
if [ "$1" = "config" ]; then
  rm -f "$TG_CLOCK_DUSS_CONFIG"
  printf '0x0 0x0 0xe03 test diag\\n' > "$TG_CLOCK_DUSS_CONFIG"
  touch "$TG_CLOCK_DUSS_TMP/dji_mb_ctrl_test.flock"
  exit 0
fi
if [ "$TG_TEST_FAIL" = "1" ]; then
  printf 'resp_msg: peer_host 0x1c01, resp_len 1, resp_data:\\n01 \\nfailed count: 0/1 v3_flag:0 \\n'
else
  printf 'resp_msg: peer_host 0x1c01, resp_len 1, resp_data:\\n00 \\nfailed count: 0/1 v3_flag:0 \\n'
fi
`, { mode: 0o755 });
  writeFileSync(conf, "original duss config\n");
  chmodSync(conf, 0o600);
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, TZ: "UTC", TG_RUN_DIR: run, TG_CONFIG_FILE: join(root, "clock.conf"),
    TG_CLOCK_DUSS_SHELL: fake, TG_CLOCK_DUSS_CONFIG: conf, TG_CLOCK_DUSS_TMP: tmp,
    TG_CLOCK_TEST_NOW: "1797449919",
  };

  const set = runBin(env, ["set", "--epoch=1797449919", "--offset=-360", "--id=r1"]);
  assert.equal(set.fields.ok, "1");
  assert.equal(readFileSync(conf, "utf8"), "original duss config\n", "the existing config content is restored");
  assert.equal(statSync(conf).mode & 0o777, 0o600, "the existing config mode is restored");
  assert.equal(existsSync(join(tmp, "dji_mb_ctrl_test.flock")), false);

  const failed = runBin({ ...env, TG_TEST_FAIL: "1" }, ["set", "--epoch=1797449919", "--offset=-360", "--id=r2"], 1);
  assert.equal(failed.fields.ok, "0");
  assert.match(failed.fields.error, /result 1/);
  assert.equal(readFileSync(conf, "utf8"), "original duss config\n", "the config is restored after a failed set");
  assert.equal(statSync(conf).mode & 0o777, 0o600);

  const missingRoot = join(TMP, "missing");
  mkdirSync(join(missingRoot, "run"), { recursive: true });
  mkdirSync(join(missingRoot, "tmp"), { recursive: true });
  const missingEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, TZ: "UTC", TG_RUN_DIR: join(missingRoot, "run"),
    TG_CONFIG_FILE: join(missingRoot, "clock.conf"), TG_CLOCK_DUSS_SHELL: join(missingRoot, "no-such-shell"),
    TG_CLOCK_DUSS_CONFIG: join(missingRoot, "duss.conf"), TG_CLOCK_DUSS_TMP: join(missingRoot, "tmp"),
  };
  const missing = runBin(missingEnv, ["set", "--epoch=1797449919", "--offset=0", "--id=m1"], 1);
  assert.equal(missing.fields.ok, "0");
  assert.match(missing.fields.error, /cannot configure duss_shell/);
  assert.match(missing.fields.error, /No such file or directory/);
});

test("program: whole-hour zones and the readback check", () => {
  const root = join(TMP, "verify");
  const run = join(root, "run"), tmp = join(root, "tmp");
  mkdirSync(run, { recursive: true });
  mkdirSync(tmp, { recursive: true });
  const log = join(root, "argv.log"), fake = join(root, "duss_shell"), conf = join(root, "duss.conf");
  writeFileSync(fake, `#!/bin/sh
printf '%s\\n' "$*" >> "$TG_TEST_LOG"
if [ "$1" = "config" ]; then
  printf '0x0 0x0 0xe03 test diag\\n' > "$TG_CLOCK_DUSS_CONFIG"
  touch "$TG_CLOCK_DUSS_TMP/dji_mb_ctrl_test.flock"
  exit 0
fi
printf 'resp_msg: peer_host 0x1c01, resp_len 1, resp_data:\\n00 \\nfailed count: 0/1 v3_flag:0 \\n'
`, { mode: 0o755 });
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, TZ: "UTC", TG_RUN_DIR: run, TG_CONFIG_FILE: join(root, "clock.conf"),
    TG_CLOCK_DUSS_SHELL: fake, TG_CLOCK_DUSS_CONFIG: conf, TG_CLOCK_DUSS_TMP: tmp, TG_TEST_LOG: log,
  };
  const set = runBin({ ...env, TG_CLOCK_TEST_NOW: "1797449919" }, ["set", "--epoch=1797449919", "--offset=-330", "--id=w1"]);
  assert.equal(set.fields.ok, "1");
  assert.equal(set.fields.offset_minutes, "-300");
  const calls = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(calls[1], "0x0 msg_send host_id=0x1c01 cmd_set=0x0 cmd_id=0x4a data=0xea070c100e2627d4fe");
  assert.equal(existsSync(conf), false, "the temporary config is removed");
  assert.equal(existsSync(join(tmp, "dji_mb_ctrl_test.flock")), false, "the flock file is removed");

  const stuck = runBin({ ...env, TG_CLOCK_TEST_NOW: "1797440000" }, ["set", "--epoch=1797449919", "--offset=-360", "--id=w2"], 1);
  assert.equal(stuck.fields.ok, "0");
  assert.match(stuck.fields.error, /the goggles accepted the time, but their clock shows \d{4}-\d{2}-\d{2} /);
  assert.equal(existsSync(conf), false, "the temporary config is removed after a readback failure");
  assert.equal(existsSync(join(tmp, "dji_mb_ctrl_test.flock")), false, "the flock file is removed after a readback failure");
});

test("program: a routing host that does not answer names the date service and the host", () => {
  const root = join(TMP, "noroute");
  const run = join(root, "run"), tmp = join(root, "tmp");
  mkdirSync(run, { recursive: true });
  mkdirSync(tmp, { recursive: true });
  const fake = join(root, "duss_shell"), conf = join(root, "duss.conf");
  writeFileSync(fake, `#!/bin/sh
if [ "$1" = "config" ]; then
  printf '0x0 0x0 0xe03 test diag\\n' > "$TG_CLOCK_DUSS_CONFIG"
  touch "$TG_CLOCK_DUSS_TMP/dji_mb_ctrl_test.flock"
  exit 0
fi
printf 'connector execute fail, ret=duss host no response\\n'
exit 160
`, { mode: 0o755 });
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, TZ: "UTC", TG_RUN_DIR: run, TG_CONFIG_FILE: join(root, "clock.conf"),
    TG_CLOCK_DUSS_SHELL: fake, TG_CLOCK_DUSS_CONFIG: conf, TG_CLOCK_DUSS_TMP: tmp,
    TG_CLOCK_TEST_NOW: "1797449919",
  };
  const r = runBin(env, ["set", "--epoch=1797449919", "--offset=-360", "--id=n1"], 1);
  assert.equal(r.fields.ok, "0");
  assert.match(r.fields.error, /goggles' date service did not answer via routing host 0x0e03; the clock was not set/);
  assert.doesNotMatch(r.fields.error, /Analog/i);
  assert.equal(existsSync(conf), false, "the temporary config is removed");
  assert.equal(existsSync(join(tmp, "dji_mb_ctrl_test.flock")), false, "the flock file is removed");
});

test("program: a FIFO at the config path does not block status", () => {
  const root = join(TMP, "fifo");
  const run = join(root, "run");
  mkdirSync(run, { recursive: true });
  const fifo = join(root, "clock.conf");
  execFileSync("mkfifo", [fifo]);
  const r = spawnSync(BIN, ["status", "--id=f1"], {
    env: { PATH: process.env.PATH, TZ: "UTC", TG_RUN_DIR: run, TG_CONFIG_FILE: fifo },
    encoding: "utf8", timeout: 3000,
  });
  assert.equal(r.error, undefined);
  const f = fields(r.stdout);
  assert.equal(f.ok, "0");
  assert.match(f.error, /not a regular file/);
});
