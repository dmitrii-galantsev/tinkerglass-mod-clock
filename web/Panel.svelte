<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { PanelClient } from "#tg/panel";
  import {
    NTP_SERVER_DEFAULT, PANEL_ENTRY, PANEL_WAIT_MS, RESULT_PATH, describeTime, formatOffset, formatUtc,
    ntpServerError, parseFields, wholeHours
  } from "./clock";

  let { client }: { client: PanelClient } = $props();
  const manifest = client.manifest;
  const resultPath = RESULT_PATH;

  let epoch = $state<number | null>(null);
  let offsetMinutes = $state(0);
  let biasMs = $state(0);
  let now = $state(Date.now());
  let ntpServer = $state("");
  let savedServer = $state("");
  let busy = $state("");
  let error = $state("");
  let note = $state("");

  const current = $derived(epoch === null ? null : Math.floor((now + biasMs) / 1000));
  const hostOffsetMinutes = $derived(-new Date(now).getTimezoneOffset());
  const hostOffset = $derived(wholeHours(hostOffsetMinutes));
  const hostHasMinutes = $derived(hostOffsetMinutes % 60 !== 0);
  const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

  let seq = 0;
  const newId = () => `${Date.now()}-${++seq}`;

  async function readResult(id: string): Promise<Record<string, string> | null> {
    try {
      const bytes = await client.readFile(resultPath);
      const fields = parseFields(new TextDecoder("utf-8").decode(bytes));
      return fields.id === id ? fields : null;
    } catch {
      return null;
    }
  }

  async function request(args: string[]): Promise<Record<string, string>> {
    const id = newId();
    await client.launch(PANEL_ENTRY, [...args, `--id=${id}`]);
    const end = Date.now() + PANEL_WAIT_MS;
    while (Date.now() < end) {
      const fields = await readResult(id);
      if (fields) {
        if (fields.ok !== "1") throw new Error(fields.error || "the clock mod refused the request");
        return fields;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    const hint = args[0] === "ntp" ? " (is the network up?)" : "";
    throw new Error(`the clock mod did not answer within ${Math.ceil(PANEL_WAIT_MS / 1000)} s${hint}`);
  }

  function apply(fields: Record<string, string>) {
    const e = Number(fields.epoch), o = Number(fields.offset_minutes);
    if (!Number.isFinite(e) || !Number.isFinite(o)) throw new Error("the clock mod returned no time");
    epoch = e;
    offsetMinutes = o;
    biasMs = e * 1000 - Date.now();
    now = Date.now();
  }

  async function refreshStatus(): Promise<void> {
    busy = "Reading the clock…";
    error = "";
    try {
      const fields = await request(["status"]);
      apply(fields);
      if (fields.ntp_server !== undefined && !ntpServer) ntpServer = fields.ntp_server;
    } catch (e) {
      error = errText(e);
    } finally {
      busy = "";
    }
  }

  async function setDeviceTime(): Promise<void> {
    busy = "Setting to this device's time…";
    error = "";
    note = "";
    try {
      const offset = wholeHours(-new Date().getTimezoneOffset());
      const epoch = Math.floor(Date.now() / 1000);
      const fields = await request(["set", `--epoch=${epoch}`, `--offset=${offset}`]);
      apply(fields);
      note = `Set to ${describeTime(Number(fields.epoch), Number(fields.offset_minutes))}.`;
    } catch (e) {
      error = errText(e);
    } finally {
      busy = "";
    }
  }

  async function syncNtp(): Promise<void> {
    error = "";
    note = "";
    const server = ntpServer.trim();
    const why = ntpServerError(server);
    if (why) { error = why; return; }
    busy = "Syncing over NTP…";
    try {
      if (server !== savedServer) {
        await client.setConfig({ ntp_server: server });
        savedServer = server;
      }
      const fields = await request(["ntp"]);
      apply(fields);
      const rtt = fields.rtt_ms === undefined ? "" : ` (${fields.rtt_ms} ms)`;
      note = `Synced from ${server}${rtt}.`;
    } catch (e) {
      error = errText(e);
    } finally {
      busy = "";
    }
  }

  let timer: ReturnType<typeof setInterval> | undefined;
  onMount(() => {
    timer = setInterval(() => { now = Date.now(); }, 500);
    void client.getConfig().then((c) => {
      const s = c.ntp_server ?? NTP_SERVER_DEFAULT;
      ntpServer = s;
      savedServer = s;
    }).catch((e) => { error = errText(e); });
    void refreshStatus();
  });
  onDestroy(() => { if (timer) clearInterval(timer); });
</script>

<div class="stack clock">
  <section class="panel">
    <div class="row between">
      <h4>Goggles time</h4>
      <button type="button" onclick={() => void refreshStatus()} disabled={!!busy}>Refresh</button>
    </div>
    {#if current !== null}
      <p class="time mono" aria-live="polite">{describeTime(current, offsetMinutes)}</p>
      <p class="small muted mono">UTC {formatUtc(current)} · {formatOffset(offsetMinutes)}</p>
    {:else}
      <p class="small muted">{busy || "No time read yet."}</p>
    {/if}
    <div class="row">
      <button type="button" onclick={() => void setDeviceTime()} disabled={!!busy}>Set to this device's time</button>
    </div>
    <p class="small muted">Don't sync while recording or flying.</p>
    {#if hostHasMinutes}
      <p class="small muted">The goggles keep whole hours only: this device's {formatOffset(hostOffsetMinutes)} will set {formatOffset(hostOffset)}.</p>
    {/if}
  </section>

  <section class="panel">
    <h4>NTP</h4>
    <div class="row fields-row">
      <label class="small">Server
        <input type="text" class="server" placeholder="pool.ntp.org" bind:value={ntpServer} disabled={!!busy} /></label>
      <button type="button" onclick={() => void syncNtp()} disabled={!!busy}>Sync over NTP</button>
    </div>
    <p class="small muted">{manifest.config?.ntp_server?.help ?? ""}</p>
  </section>

  {#if busy}<p class="small" role="status">{busy}</p>{/if}
  {#if note}<p class="small" role="status">{note}</p>{/if}
  {#if error}<p class="small note err" role="alert">{error}</p>{/if}
</div>

<style>
  .clock { gap: 14px; }
  .panel { display: grid; gap: 8px; }
  h4 { margin: 0; font-size: 0.95em; }
  .between { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .time { margin: 0; font-size: 1.25em; font-weight: 600; }
  .fields-row { align-items: flex-end; }
  label.small { display: grid; gap: 4px; font-weight: 560; }
  input { padding: 4px 6px; border: 1px solid var(--line); border-radius: var(--r-sm); background: transparent; color: inherit; }
  input.server { min-width: 13em; }
  .err { color: #b42318; }
</style>
