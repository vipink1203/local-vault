// Whether an app was ever the one in front, from the Mac's own log. Tests must leave the keyboard with the person using the Mac.
import { execFileSync } from 'node:child_process';
const at = d => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' ');
export function cameForward(pid, from, to = new Date()) {
  const log = execFileSync('/usr/bin/log', ['show', '--start', at(from), '--end', at(new Date(+to + 1000)), '--style', 'compact', '--predicate', `process == "launchservicesd" AND eventMessage CONTAINS "pid=${pid} "`], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (!/pid=/.test(log)) throw new Error('the Mac log has nothing on this app, so this could not be checked');
  return new RegExp(`SETFRONT: pid=${pid} `).test(log);
}
