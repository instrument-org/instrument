import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * Addresses a request made on behalf of a file must not reach: this computer
 * (loopback, "this host"), the networks it sits on (RFC 1918, CGNAT, IPv6
 * unique local), link-local (which holds the cloud metadata endpoint
 * 169.254.169.254), and multicast and reserved space, in both families.
 */
const PRIVATE_RANGES = new BlockList();
PRIVATE_RANGES.addSubnet("0.0.0.0", 8, "ipv4");
PRIVATE_RANGES.addSubnet("10.0.0.0", 8, "ipv4");
PRIVATE_RANGES.addSubnet("100.64.0.0", 10, "ipv4");
PRIVATE_RANGES.addSubnet("127.0.0.0", 8, "ipv4");
PRIVATE_RANGES.addSubnet("169.254.0.0", 16, "ipv4");
PRIVATE_RANGES.addSubnet("172.16.0.0", 12, "ipv4");
PRIVATE_RANGES.addSubnet("192.168.0.0", 16, "ipv4");
PRIVATE_RANGES.addSubnet("224.0.0.0", 4, "ipv4");
PRIVATE_RANGES.addSubnet("240.0.0.0", 4, "ipv4");
PRIVATE_RANGES.addAddress("::", "ipv6");
PRIVATE_RANGES.addAddress("::1", "ipv6");
PRIVATE_RANGES.addSubnet("fc00::", 7, "ipv6");
PRIVATE_RANGES.addSubnet("fe80::", 10, "ipv6");
PRIVATE_RANGES.addSubnet("ff00::", 8, "ipv6");

/**
 * Whether an IP address is one of the private ranges above. An IPv4 address
 * written as IPv6 (`::ffff:127.0.0.1`, or `::ffff:7f00:1` as a URL spells it)
 * is judged by `BlockList` as the IPv4 address it is. Anything that is not an
 * IP address counts as private, so a caller can never connect to what it
 * failed to read.
 */
export function isPrivateAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const family = isIP(bare);
  if (family === 4) {
    return PRIVATE_RANGES.check(bare, "ipv4");
  }
  if (family === 6) {
    return PRIVATE_RANGES.check(bare, "ipv6");
  }
  return true;
}

/** Every address a host name stands for. */
export async function addressesOf(host: string): Promise<string[]> {
  const found = await lookup(host, { all: true, verbatim: true });
  return found.map(({ address }) => address);
}

/**
 * The address to connect to for a host, or nothing when it is private or
 * stands for any private address: a name with one public and one private
 * answer is refused, so which one a connection would pick never matters.
 */
export async function publicAddressOf(
  hostname: string,
  resolve: (host: string) => Promise<string[]> = addressesOf,
): Promise<string | undefined> {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    return isPrivateAddress(host) ? undefined : host;
  }
  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch {
    return undefined;
  }
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    return undefined;
  }
  return addresses[0];
}
