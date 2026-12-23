// Which files may hold secrets. One list, used by the file tools, search,
// /review and the instruction files, so they always agree.
const FOLDERS = new Set(['.git', '.ssh', '.gnupg', '.aws', '.azure', '.kube', 'node_modules']);

const FILES = [
  // .env, .env.local, prod.env, but not the samples people commit.
  /^(?!.*\.env\.(example|sample|template|dist)$)(.*\.env|\.env\..+)$/,
  /^\.(git_credentials|npmrc|netrc|pypirc|pgpass|htpasswd|dockercfg)$/,
  /^_netrc$/,
  /^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/,
  /\.(pem|key|p12|pfx|jks|keystore|ppk|kdbx|tfstate)$/,
  /^(.*[_.])?service_?account.*\.json$/,
  /^(client_secret.*|.*credentials|secrets?)\.(json|ya?ml|toml|ini)$/
];

// Hyphens and underscores count as the same, and so do capitals, because
// macOS and Windows open .ENV and .env as one file.
const plain = name => name.toLowerCase().replace(/\u002d/g, '_');

export function mayHoldSecrets(target) {
  return String(target)
    .split(/[\\/]/)
    .some(name => FOLDERS.has(name.toLowerCase()) || FILES.some(pattern => pattern.test(plain(name))));
}

// A private key under any other name still starts with this line.
export function holdsPrivateKey(text) {
  return /^\u002d{5}BEGIN ([A-Z0-9]+ )*PRIVATE KEY( BLOCK)?\u002d{5}\s*$/m.test(text);
}
