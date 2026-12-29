import { InferenxClient } from "@inferenx/sdk-client";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { ColorPalette } from "./colors.js";
import { backupPathOf, saveSession, type CliSessionState } from "./session.js";

interface SavedSession {
  path: string;
  active: boolean;
  state: CliSessionState;
}

interface SessionsIo {
  stdout: (text: string) => void;
  client?: Pick<InferenxClient, "getChannelStatus">;
}

function read(path: string): CliSessionState | null {
  try {
    const state = JSON.parse(readFileSync(path, "utf8")) as CliSessionState;
    return typeof state.channelId === "string" && typeof state.commitmentSecret === "string" ? state : null;
  } catch {
    return null;
  }
}

/** The active session and its backups, newest first. A file that is no session is left out. */
export function listSessions(sessionPath: string): SavedSession[] {
  const dir = dirname(sessionPath);
  const name = basename(sessionPath);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.startsWith(`${name}.`) && f.endsWith(".bak.json")) : [];
  const sessions = [sessionPath, ...files.map((f) => join(dir, f))].flatMap((path) => {
    const state = read(path);
    return state ? [{ path, active: path === sessionPath, state }] : [];
  });
  return sessions.sort((a, b) => Number(b.active) - Number(a.active) || String(b.state.updatedAt).localeCompare(String(a.state.updatedAt)));
}

/** Finds a session by its channel ID, by the start of it, or by the path of its file. */
function pick(sessions: SavedSession[], wanted: string | undefined, action: string): SavedSession {
  if (!wanted) throw new Error(`Say which one: inferenx sessions ${action} <channel>. \`inferenx sessions\` lists them. Nothing was done.`);
  const byPath = existsSync(wanted) && statSync(wanted).isFile() ? resolve(wanted) : undefined;
  if (byPath) {
    const known = sessions.find((s) => resolve(s.path) === byPath);
    if (known) return known;
    const state = read(byPath);
    if (!state) throw new Error(`${wanted} is not an Inferenx session. Nothing was done.`);
    return { path: byPath, active: false, state };
  }
  const matches = sessions.filter((s) => s.state.channelId.startsWith(wanted.toUpperCase()));
  if (matches.length === 0) throw new Error(`No saved session starts with "${wanted}". \`inferenx sessions\` lists them. Nothing was done.`);
  // A copy of the active session is the same channel, so it is no second match.
  const channels = new Set(matches.map((s) => s.state.channelId)).size;
  if (channels > 1) {
    throw new Error(`"${wanted}" fits ${channels} channels. Write more of the channel ID. Nothing was done.`);
  }
  return matches.find((s) => (action === "restore" ? !s.active : true)) ?? matches[0]!;
}

async function stateOf(session: SavedSession, io: SessionsIo): Promise<{ status: string; balanceUnits: bigint | null }> {
  const { gatewayUrl, network, channelId } = session.state;
  try {
    const client = io.client ?? new InferenxClient({ gatewayUrl, network });
    const answer = (await client.getChannelStatus(channelId)) as { status?: string; balanceUnits?: string };
    return { status: answer.status ?? "unknown", balanceUnits: answer.balanceUnits === undefined ? null : BigInt(answer.balanceUnits) };
  } catch {
    return { status: "unknown", balanceUnits: null };
  }
}

const amount = (units: bigint) => `${units / 10_000_000n}.${String(units % 10_000_000n).padStart(7, "0").replace(/0{1,5}$/, "")}`;

/** `inferenx sessions [list|backup|restore|delete]`. Keys are never printed. */
export async function runSessionsCommand(
  positionals: string[],
  flags: Record<string, string | boolean>,
  sessionPath: string,
  io: SessionsIo,
  c: ColorPalette,
): Promise<number> {
  const action = positionals[0] ?? "list";
  const force = flags.force !== undefined;
  // `delete --force CB7H` reads the channel as the option's value.
  const wanted = positionals[1] ?? (typeof flags.force === "string" ? flags.force : undefined);
  const say = (text: string) => io.stdout(`${text}\n`);
  const sessions = listSessions(sessionPath);
  const active = sessions.find((s) => s.active);

  if (action === "list") {
    if (sessions.length === 0) {
      say(`No saved sessions in ${c.id(dirname(sessionPath))}. Run \`inferenx open\` to open a channel.`);
      return 0;
    }
    const states = flags.offline !== undefined ? [] : await Promise.all(sessions.map((s) => stateOf(s, io)));
    sessions.forEach((s, i) => {
      const asset = s.state.assetCode === "NATIVE" ? "XLM" : s.state.assetCode;
      const live = states[i];
      const money = live?.balanceUnits != null && live.status !== "CLOSED" ? `, ${amount(live.balanceUnits)} ${asset} left` : "";
      say(`${s.active ? c.okBold("active") : c.label("backup")}  ${c.id(s.state.channelId)}`);
      say(`        ${s.state.network}, ${live ? `${live.status}${money}` : asset}, saved ${String(s.state.updatedAt).slice(0, 16).replace("T", " ")} UTC`);
      say(`        ${c.label(s.path)}`);
    });
    if (sessions.some((s) => !s.active)) say(`\nUse a backup again with: inferenx sessions restore <first letters of its channel>`);
    return 0;
  }

  if (action === "backup") {
    if (!active) throw new Error(`There is no active session in ${sessionPath}. Nothing was done.`);
    const path = backupPathOf(sessionPath, active.state.channelId);
    saveSession(active.state, path);
    say(`${c.okBold("Backed up")} ${active.state.channelId}`);
    say(`  ${path}`);
    say("  This file holds the channel's keys. Anyone who has it can spend from the channel.");
    return 0;
  }

  if (action === "restore") {
    const chosen = pick(sessions, wanted, "restore");
    if (chosen.state.channelId === active?.state.channelId) {
      say(`${chosen.state.channelId} is the active session already.`);
      return 0;
    }
    if (active) saveSession(active.state, backupPathOf(sessionPath, active.state.channelId));
    saveSession(chosen.state, sessionPath);
    // Only our own backup is moved. A file from elsewhere stays where it is.
    if (sessions.some((s) => s.path === chosen.path)) rmSync(chosen.path);
    say(`${c.okBold("Restored")} ${chosen.state.channelId} (${chosen.state.network})`);
    if (active) say(`  ${active.state.channelId} is a backup now.`);
    return 0;
  }

  if (action === "delete") {
    const chosen = pick(sessions, wanted, "delete");
    const { channelId } = chosen.state;
    if (!force) {
      const live = await stateOf(chosen, io);
      if (live.status !== "CLOSED") {
        throw new Error(
          `${channelId} is ${live.status === "unknown" ? "not known to be closed, because its gateway did not say" : live.status}. ` +
            "Without its keys you cannot spend from it or close it. Close it first, or add --force. Nothing was deleted.",
        );
      }
    }
    const paths = sessions.filter((s) => s.state.channelId === channelId).map((s) => s.path);
    for (const path of paths.length > 0 ? paths : [chosen.path]) rmSync(path);
    say(`${c.okBold("Deleted")} the saved keys of ${channelId}`);
    return 0;
  }

  throw new Error(`Unknown: sessions ${action}. Use list, backup, restore or delete. Nothing was done.`);
}
