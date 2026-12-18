/**
 * Path safety for the host's disk access. The host is the **only** tier that touches the filesystem (the
 * `tallysim` core never does), and every path that reaches it from a tool call — a `load` argument, the
 * startup `--setup` file, the `--out` directory — must resolve to somewhere **inside a configured root**.
 * {@link resolveWithinRoot} is the one choke point: it maps a caller path (absolute or relative to the root)
 * to an absolute path and throws if that path escapes the root, so a tool call can never read or write
 * arbitrary disk. See `docs/design.md` § Control / the host.
 */

import { isAbsolute, relative, resolve, sep } from 'node:path'

/**
 * Resolve `candidate` to an absolute path confined to `root`. A relative `candidate` is resolved against
 * `root`; an absolute one is taken as-is. Throws if the result lands outside `root` (a `..` traversal, or an
 * absolute path elsewhere). The root itself resolves to the root. `root` is resolved first, so a relative
 * root (e.g. the process cwd) is handled consistently.
 */
export function resolveWithinRoot(root: string, candidate: string): string {
	const rootAbs = resolve(root)
	const abs = isAbsolute(candidate) ? resolve(candidate) : resolve(rootAbs, candidate)
	const rel = relative(rootAbs, abs)
	// `rel === ''` ⇒ the root itself; a leading `..` segment or an absolute `rel` ⇒ the path escaped the root.
	if (rel !== '' && (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))) {
		throw new Error(`path escapes the configured root (${candidate} is not under ${rootAbs})`)
	}
	return abs
}
