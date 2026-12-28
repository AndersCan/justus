const NAMES: Readonly<Record<string, string>> = {
  darwin: "Mac",
  win32: "Windows PC",
  linux: "Linux computer",
};

/** What a computer calls itself until its person gives it a name. Not its network name: that can hold a full name. */
export function nameOfComputer(platform: string): string {
  return NAMES[platform] ?? "Computer";
}
