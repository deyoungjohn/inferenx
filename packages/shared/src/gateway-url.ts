/** Names that only a local network can resolve. None of them can be registered on the internet. */
const LOCAL_NAME = /^(?:[^.]+|.+\.(?:localhost|local|internal|lan|home\.arpa))$/;
/** This computer, private networks (RFC 1918) and addresses that computers give themselves. */
const LOCAL_IPV4 = /^(?:127|10|192\.168|169\.254|172\.(?:1[6-9]|2\d|3[01]))\./;
/** The same for IPv6: this computer, private networks (fc00::/7) and the own network segment (fe80::/10). */
const LOCAL_IPV6 = /^\[(?:::1\]|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/;

/**
 * Whether signed requests may go to this address. They need `https://`, except on this computer and on
 * the local network. The URL parser has already turned every spelling of an IP address into the usual one.
 */
export function isSecureOrLocalUrl(rawUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol === "https:") return true;
  if (url.protocol !== "http:") return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[")) return LOCAL_IPV6.test(host);
  if (/^[\d.]+$/.test(host)) return LOCAL_IPV4.test(host);
  return LOCAL_NAME.test(host);
}

/** Throws unless signed requests may go to this address. */
export function assertSecureOrLocalUrl(rawUrl: string): void {
  if (isSecureOrLocalUrl(rawUrl)) return;
  throw new Error(`Refused: ${rawUrl} is not encrypted. Use https://. Plain http:// works only on this computer and on your local network.`);
}
