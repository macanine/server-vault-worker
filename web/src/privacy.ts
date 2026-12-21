const addressRuns = /(^|[^\w])([a-f\d:.]+)/gi;
const ipv4 = /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b(?!\.\d)/g;

function maskAddressRun(run: string): string {
  const value = run.replace(/\.+$/, '');
  const suffix = run.slice(value.length);
  const prefix = /^:[^:]/.test(value) ? ':' : '';
  const address = value.slice(prefix.length);

  if (address.indexOf(':') !== address.lastIndexOf(':')) {
    try {
      const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
      const visible = canonical.split('::')[0].split(':').filter(Boolean).slice(0, 2).join(':');
      return `${prefix}${visible ? `${visible}:` : ''}••••:…${suffix}`;
    } catch { /* Colons also occur in timestamps and shell snippets. */ }
  }

  return value.replace(ipv4, (ip, first, second, third, fourth) => {
    const valid = [first, second, third, fourth].every((part: string) => Number(part) <= 255);
    return valid ? `${first}.${second}.•••.•••` : ip;
  }) + suffix;
}

export function maskIpAddresses(text: string): string {
  return text.replace(addressRuns, (_, boundary: string, address: string) => boundary + maskAddressRun(address));
}
