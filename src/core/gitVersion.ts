import { execFileSync } from 'node:child_process';
import { PROJECT_ROOT } from '../config/paths.ts';

/**
 * Which version of the app is running, as the git commit its code came from (owner, 2026-12-30: the git commit is the
 * app's version). Read once, when the app starts, because an update can change the folder under a running app.
 * "+changes" means the code had edits that aren't in that commit. Empty when there is no git folder (a portable copy).
 */
function read(): string {
  const git = (...args: string[]) => execFileSync('git', ['--no-optional-locks', '-C', PROJECT_ROOT, ...args], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    const commit = git('rev-parse', '--short=12', 'HEAD');
    return git('status', '--porcelain', '--', 'src', 'package-lock.json') ? `${commit}+changes` : commit;
  } catch {
    return '';
  }
}

export const APP_COMMIT = read();
