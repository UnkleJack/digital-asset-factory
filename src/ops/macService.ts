// The Mac background service (a LaunchAgent made by "npm run install:macos") that starts Asset Foundry at
// login and restarts it if it stops. Because launchd restarts it, stopping the server for real means
// unloading the service ("bootout"); it loads again at the next login. The Log off button and
// "npm run update" use this to stop it, and the app launcher uses it to start it again.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** launchd's name for the service. Internal identifier: never rename it, or the installed service is orphaned. */
export const SERVICE_LABEL = 'com.assetfoundry.server';

/** Runs a command and returns what it printed; throws when it fails. Tests pass a fake one. */
export type Run = (cmd: string, args: string[]) => string;

export interface ServiceEnv {
  platform?: NodeJS.Platform;
  home?: string;
  uid?: number;
  run?: Run;
  exists?: (path: string) => boolean;
}

const defaultRun: Run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });

function env(e: ServiceEnv) {
  return {
    platform: e.platform ?? process.platform,
    home: e.home ?? homedir(),
    uid: e.uid ?? process.getuid?.() ?? 0,
    run: e.run ?? defaultRun,
    exists: e.exists ?? existsSync,
  };
}

export const servicePlistPath = (home = homedir()) => join(home, 'Library', 'LaunchAgents', `${SERVICE_LABEL}.plist`);
export const serviceDomain = (uid = process.getuid?.() ?? 0) => `gui/${uid}`;
export const serviceTarget = (uid = process.getuid?.() ?? 0) => `${serviceDomain(uid)}/${SERVICE_LABEL}`;

/** True on a Mac where the background service is installed (its file is in ~/Library/LaunchAgents). */
export function serviceInstalled(e: ServiceEnv = {}): boolean {
  const o = env(e);
  return o.platform === 'darwin' && o.exists(servicePlistPath(o.home));
}

/** What launchd says about the service: whether it is loaded, and the process it is running, if any. */
export function serviceStatus(e: ServiceEnv = {}): { loaded: boolean; pid: number | null } {
  const o = env(e);
  if (o.platform !== 'darwin') return { loaded: false, pid: null };
  try {
    const out = o.run('launchctl', ['print', serviceTarget(o.uid)]);
    const m = /^\s*pid = (\d+)\s*$/m.exec(out);
    return { loaded: true, pid: m ? Number(m[1]) : null };
  } catch {
    return { loaded: false, pid: null };
  }
}

/** Unloads the service: launchd stops the server (a normal shutdown signal) and does not restart it. */
export function stopService(e: ServiceEnv = {}): boolean {
  const o = env(e);
  if (o.platform !== 'darwin') return false;
  try {
    o.run('launchctl', ['bootout', serviceTarget(o.uid)]);
    return true;
  } catch {
    return false;
  }
}

/** Starts the service again: loads it (it starts at once), or, when it is still loaded, kicks it. False if it can't. */
export function startService(e: ServiceEnv = {}): boolean {
  const o = env(e);
  if (!serviceInstalled(e)) return false;
  try {
    o.run('launchctl', ['bootstrap', serviceDomain(o.uid), servicePlistPath(o.home)]);
    return true;
  } catch {
    // Already loaded (bootstrap refuses then): ask launchd to start it if it isn't running.
  }
  try {
    o.run('launchctl', ['kickstart', serviceTarget(o.uid)]);
    return true;
  } catch {
    return false;
  }
}
