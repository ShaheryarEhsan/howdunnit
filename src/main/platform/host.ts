/** The system this process is running on. Window code reads the platform here, not from `process` itself. */
export function hostPlatform(): string {
  return process.platform;
}
