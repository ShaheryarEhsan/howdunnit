// Types for check-package.mjs, which tests import; keep in step with that file.
/** What is wrong with the unpacked app in `dir`: an empty list when it is as it should be.
 *  `arch` is the `--arch=` override (`x64` or `arm64`); omit it to infer the arch. */
export function checkPackage(dir: string, arch?: string): string[];
/** The `--arch=` value from the command line, or undefined when the flag was omitted. */
export function readArchOption(argv: readonly string[]): string | undefined;
/** The folder and `--arch=` on the command line. Any other `--` flag is refused. */
export function parseArgs(argv: readonly string[]): { folder: string | undefined; arch: string | undefined };
