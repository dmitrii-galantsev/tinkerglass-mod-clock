# Clock

Set the goggles' date and time from the web panel or NTP on the goggles. The time is set through
DJI's own `sys_event_set_date` DUSS call, which also writes the GFSK RTC, so it survives a reboot.
There is no `/dev/rtc` on Goggles 3; a plain `date` command does not persist.

The platform's `tg clock` (added in tinkerglass PR #273) sets the same clock through DJI's DUML
message, falling back to the same DUSS call on the Goggles 3, and works alongside this mod; the
mod does not need it. This mod adds the web panel, the on-goggles NTP sync and the Home and page
status.

## Ways to set it

- **Platform CLI**: `tg clock` (from the tinkerglass platform, PR #273) shows the goggles' time
  next to the computer's; `tg clock sync` sets it to the computer's time and time zone,
  `tg clock set "YYYY-MM-DD HH:MM[:SS]"` sets a chosen time, and `--offset=±HH:MM` sets another
  zone. It does not go through this mod and does not offer NTP.
- **Web panel** (the Clock card in the app): shows the goggles' time, sets it to this computer's
  time, sets a chosen local time and UTC offset, or syncs over NTP using the `ntp_server` setting.
- **On the goggles**: More → tinkerglass → Mods → Clock → **Sync over NTP** runs the same NTP
  query without a host. The mod's Home row and page show the last result and any failure.

The NTP server setting (`ntp_server`, default `pool.ntp.org`) takes a hostname or IPv4 address,
optionally with `:PORT` (default UDP 123). The goggles' current network must reach it. On a
network without DNS (for example the Network mod's join, whose DHCP lease adds no default route),
set an IPv4 address on that LAN or add the route yourself; the clock mod does not alter routes.

## How the date is set

`sys_event_set_date` is index `0x4a` in `dji_sys`'s DUSS descriptor (`cmd_set 0x0`). Its payload
is 9 bytes: local time as little-endian `year u16`, then `month`, `day`, `hour`, `min`, `sec`,
then a signed little-endian `int16` UTC offset in minutes east (for example
`ea070c100d262798fe` is 2026-12-16 13:38:39 at GMT-6). It also updates the timezone and forwards
the time to time-sync peers.

The program sends it through `/system/bin/duss_shell` with a temporary configuration whose
`target_host` is the GFSK agent (`0x0e03`), which can route to `glass:1` (`0x1c01`). A
`target_host` of `0x1c01` would run the shell inside `dji_sys` and fail with `-1007`. The
temporary `/data/dji/duss_shell.conf` and the `dji_mb_ctrl_*.flock` files in `/tmp` it creates are
removed afterwards; an existing `duss_shell.conf` is restored. A successful response is
`resp_len 1` with data `00`. While Analog is active, the GFSK agent is stopped about a minute
after start and the call fails with `host no response`: set the clock before opening Analog, or
power-cycle the goggles and set it soon after start.

## Files and values

The mod's own values are in `contract.json` (generated into `gen/tg_clock_contract.h`):
- `clock/*`: program name and the files in `run/clock/` (`result` for the last request, `home` for
  Home and the page, `lock` serialising runs).
- `duss/*`: the `duss_shell` path, temporary config path and cleanup patterns, hosts and IDs.
- `ntp/*`: default server, port, timeout, epoch offset and checked stratum range.
- `time/*`: accepted year range and offset limit.
- `panel/result_path`: the result file the standalone panel reads after launching the program
  (`/data/tinkerglass/run/clock/result`, the platform's `paths.run` and the mod id joined). It
  lives here because the SDK's `panelPaths` has no run root yet.

The program writes `run/clock/result` as `key=value` lines (with `id`, `state=done`, `action`,
`ok`, and on failure `error`), which the panel reads after a launch request. It holds the process
briefly after answering so `core.link`'s ready check sees it (short-lived menu apps otherwise
exit before a launch request's `ready` check). `home` uses `tg_status.h`'s lines (`tone`, `value`,
`detail`, `short`) and persists the last set or NTP result.

## What has been checked

Host tests cover the shared date math, payload and manifest checks (`test/clock.test.ts`), and the
C core and program compiled for the host with a fake `duss_shell`, plus an NTP round trip against
a local UDP server (`test/clock_c.test.ts`).

On hardware (Goggles 3, fw `01.00.1600`): `sys_event_set_date` through `duss_shell` set the
clock, left no `duss_shell.conf` or flock files, and the time was kept through a reboot (a plain
`date` was lost at the reboot before it), verified separately from the mod on the platform's
`tg clock`; the mod's program answered status, set and NTP over the Network mod's joined Wi-Fi
against a LAN server and a public server. **Not yet validated**: the review-fixed build, the web
panel against the goggles, a reboot with the Clock mod installed, other firmwares and other time
zones.

## Developing and testing locally

The mod is a standalone repository, the layout upstream mods use: `mod.json`, sources, `test/`,
`contract.json` with its generated `gen/` header, `web/` and the release workflow. Clone the
[tinkerglass](https://github.com/tinkerglass-org/tinkerglass) platform repository (requires
Node ≥ 24, pnpm, and Android NDK r25+) and place this checkout under `mods-external/`:

```sh
git clone https://github.com/tinkerglass-org/tinkerglass
git clone https://github.com/dmitrii-galantsev/tinkerglass-mod-clock tinkerglass/mods-external/clock
cd tinkerglass && pnpm install
```

The mod's tests import the platform's `host/testing.ts` and `host/leftovers.ts`, so run them from
the platform checkout (using a copy avoids symlink resolution; with a symlink set
`NODE_OPTIONS="--preserve-symlinks --preserve-symlinks-main"`):

```sh
pnpm exec tsx --test --test-force-exit --import=./host/leftovers.ts mods-external/clock/test/clock.test.ts mods-external/clock/test/clock_c.test.ts
```

External checkouts in `mods-external/` are picked up automatically regardless of `maturity`:

```sh
./tg dev build --experimental       # compile platform + local mods in mods-external/ (also regenerates gen/)
./tg dev push clock                 # RAM install on the goggles (gone after a reboot)
./tg logs -f --mod clock            # follow your mod's logs
./tg web                            # local web app with live rebuilds of mods-external/
```

To build a standalone marketplace release archive (`out/tinkerglass-mod.zip`) locally, including
the web panel:

```sh
./tg dev panel --dir=mods-external/clock
./tg dev pack --dir=mods-external/clock --panel="$PWD/out/panels/clock"
```

## Publishing to the marketplace

1. **Add the repository topic:** in the GitHub repository's **About** settings, add the topic
   `tinkerglass-mod`. The mod proxy and CLI reject repositories without it.
2. **Keep [`.github/workflows/ci.yml`](.github/workflows/ci.yml):** it runs tinkerglass's
   reusable `mod-build.yaml` on pushes/PRs and `mod-release.yml` on `v*` tags (pinned to a
   `tinkerglass-org/tinkerglass` commit SHA).
3. **Tag a release:** set `"version"` in `mod.json` to a plain SemVer version (no prerelease
   suffix), commit, and push a matching `v<version>` tag:

   ```sh
   git tag v0.1.0
   git push origin main v0.1.0
   ```

   CI validates `mod.json`, builds `tinkerglass-mod.zip` (including any `web.panel`), attaches a
   GitHub Actions build-provenance attestation, publishes the GitHub release, and announces it to
   `https://api.tinkerglass.org`.

### Trust and visibility

By default, the tinkerglass web app and CLI only list and install mods built in
`tinkerglass-org` or attested by tinkerglass maintainers.

- Anyone can test or install third-party mods immediately by enabling **Developer mode → Show and
  install untrusted mods** in the web app (or passing `--allow-untrusted` to `./tg mod`).
- Maintainers can vouch for a third-party release with `./tg mod attest <repository-url>`, which
  makes that release trusted in the default catalog.
- Mods can also be added to the `tinkerglass-org` GitHub organization on request so their releases
  are trusted by default.

## Further reading

- [Writing a mod (`docs/mods.md`)](https://github.com/tinkerglass-org/tinkerglass/blob/main/docs/mods.md) — `mod.json` schema, rules for code inside `dji_glasses`, web panels, contracts, and the hub
- [Home and status files (`docs/mods.md#home`)](https://github.com/tinkerglass-org/tinkerglass/blob/main/docs/mods.md#home) — cards, pills, footer, and logs
- [Local mod development (`docs/dev.md#local-mod-checkouts`)](https://github.com/tinkerglass-org/tinkerglass/blob/main/docs/dev.md#local-mod-checkouts) — toolchain setup, live web panels, and testing
