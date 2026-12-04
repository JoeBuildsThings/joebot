// JOEBOT needs Node 20.12 or newer (process.loadEnvFile, AbortSignal.any).
// Imported first by every entry point so an old Node gets a plain message,
// not a crash deep inside startup. Linux Mint's apt nodejs is too old.
const MIN = [20, 12];

export function nodeTooOld(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number);
  return major < MIN[0] || (major === MIN[0] && minor < MIN[1]);
}

if (nodeTooOld()) {
  console.error(
    `JOEBOT needs Node ${MIN.join('.')} or newer, and this is Node ${process.versions.node}.\n` +
      'Install Node 22 with nvm: https://github.com/nvm-sh/nvm, then run nvm install 22.'
  );
  process.exit(1);
}
