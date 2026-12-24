/** Address helpers shared by the composer and the server. No dependencies. */

/** Splits free text on commas, semicolons and line breaks outside quotes. */
export function splitAddresses(text: string): string[] {
  return (text.match(/(?:"[^"]*"|<[^>]*>|[^,;\n"<])+/g) ?? []).map((item) => item.trim()).filter(Boolean);
}

export function addressOf(value: string): string {
  return (value.match(/<([^<>]+)>\s*$/)?.[1] ?? value).trim().toLowerCase();
}

const ADDRESS = /^[^\s@<>()[\],;:"\\]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

export function isValidAddress(value: string): boolean {
  const address = addressOf(value);
  return address.length <= 254 && ADDRESS.test(address);
}

export function findInvalidAddresses(values: string[]): string[] {
  return values.filter((value) => !isValidAddress(value));
}
