const COMPUTERS: Readonly<Record<string, string>> = {
  darwin: "Mac",
  win32: "Windows PC",
  linux: "Linux computer",
};

const PHONES: Readonly<Record<string, string>> = {
  ios: "iPhone",
  android: "Android phone",
};

interface NameOptions {
  /** A phone is tried out on a computer. */
  isPhone: boolean;
}

/** What this device calls itself until its person gives it a name. Not its network name: that can hold a full name. */
export function nameOfDevice(platform: string, options: NameOptions): string {
  if (options.isPhone) return PHONES[platform] ?? "Phone";
  return COMPUTERS[platform] ?? PHONES[platform] ?? "Computer";
}

/** Whether Justus runs on a computer here, and not on a phone. */
export function isComputerPlatform(platform: string): boolean {
  return COMPUTERS[platform] !== undefined;
}
