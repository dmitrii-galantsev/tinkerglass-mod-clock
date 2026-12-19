# Clock

Sets the goggles' date and time from the web panel or over NTP on the goggles. It uses DJI's
`sys_event_set_date` DUSS call, which also writes the GFSK RTC, so the time survives a reboot; a
plain `date` command does not persist. The platform's `tg clock` sets the same clock directly; use
it for a chosen date or UTC offset.

## Ways to use it

- **Web panel** (the Clock card in the app): sets the goggles to this computer's time and UTC
  offset, or syncs over NTP, and shows the time that was set or the error.
- **On the goggles**: More > tinkerglass > Mods > Clock > **Sync over NTP**. The Home row and the
  mod's page show the last result or failure.

## Settings

`ntp_server` (default `pool.ntp.org`) is a hostname or IPv4 address, queried on UDP 123 once per
sync. The goggles' current network must reach it; on a network without DNS (for example the Network
mod's join, which adds no default route), use an IPv4 address or add the route yourself. The mod
does not change routes.

## Limits

- The goggles keep whole hours only; minutes in a time zone are dropped. The panel says so when
  this computer's zone has minutes.
- Do not sync while recording or flying: the time jumps.
- After `sys_event_set_date` answers, the mod reads the goggles' system clock and fails if it is
  not within 2 s of the time it set.
- The call goes through `/system/bin/duss_shell` with a temporary config routed via `0x0e03` to
  `dji_sys`. The temporary `/data/dji/duss_shell.conf` and the `dji_mb_ctrl_*.flock` files in
  `/tmp` are removed afterwards, and an existing `duss_shell.conf` is restored. If the date
  service does not answer, the error says so and that the clock was not set.
- UTC+0 through DUSS is untested on Goggles 3.

## What has been checked

On hardware (Goggles 3, fw `01.00.1600`): `sys_event_set_date` through `duss_shell` set the clock
(89 days behind at the time), logged `TIME_SYNC: sync time to GFSK success`, left no temporary
config or flock files, and the time was right after a reboot (a plain `date` was lost at the
reboot before it). NTP was checked over the Network mod's joined Wi-Fi against a LAN server and a
public server. **Not yet validated**: this build, the web panel against the goggles, a reboot with
the Clock mod installed, other firmwares and time zones.

## Files and values

`src/clock.c` is the whole program; the values it and the panel use are in `contract.json`,
generated into `gen/tg_clock_contract.h`. The panel reads its result through `panel.result_path`
because the SDK's `panelPaths` has no run root yet.

## Developing and testing locally

Clone the [tinkerglass](https://github.com/tinkerglass-org/tinkerglass) platform (Node >= 24, pnpm,
Android NDK r25+) and place this checkout under `mods-external/clock`:

```sh
git clone https://github.com/dmitrii-galantsev/tinkerglass-mod-clock tinkerglass/mods-external/clock
cd tinkerglass && pnpm install
pnpm exec tsx --test --test-force-exit --import=./host/leftovers.ts mods-external/clock/test/clock.test.ts
./tg dev build --experimental
./tg dev panel --dir=mods-external/clock
./tg dev pack --dir=mods-external/clock --panel="$PWD/out/panels/clock"
```

The tests import the platform's `host/testing.ts` and `host/leftovers.ts`. With a symlinked
checkout, set `NODE_OPTIONS="--preserve-symlinks --preserve-symlinks-main"`.

## Publishing

Add the topic `tinkerglass-mod` to the GitHub repository, keep the pinned
`.github/workflows/ci.yml`, set a plain SemVer `version` in `mod.json`, then push `main` and the
matching `v<version>` tag (`git tag v0.1.0 && git push origin main v0.1.0`). CI builds and
attests the release; untrusted third-party releases install with Developer mode enabled or after
`./tg mod attest <repository-url>`.

See the platform's [mods guide](https://github.com/tinkerglass-org/tinkerglass/blob/main/docs/mods.md).
