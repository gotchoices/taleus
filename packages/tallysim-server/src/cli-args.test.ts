/**
 * The command-line flag parser ({@link parseServerArgs}): pure string parsing, no disk. Covers the defaults
 * (root = cwd, out = root), each flag, the `--help`/`-h` short-circuit, and the error paths (a missing flag
 * value, an unknown argument). Path resolution and the actual boot wiring are `bin.ts`'s job (exercised by the
 * spawn suite); this is the parse layer alone.
 */

import { parseServerArgs } from './cli-args.js'

describe('parseServerArgs', () => {
	it('defaults root to the process cwd and out to the root when neither flag is given', () => {
		const args = parseServerArgs([])
		expect(args.root).toBe(process.cwd())
		expect(args.outDir).toBe(process.cwd())
		expect(args.setupPath).toBeUndefined()
		expect(args.help).toBe(false)
	})

	it('reads --root, --out, and --setup values', () => {
		const args = parseServerArgs(['--root', '/r', '--out', '/r/out', '--setup', '/r/world.json'])
		expect(args).toEqual({ root: '/r', outDir: '/r/out', setupPath: '/r/world.json', noStdio: false, help: false })
	})

	it('leaves wsPort undefined when --ws-port is not given (MCP-only, headless)', () => {
		expect(parseServerArgs([]).wsPort).toBeUndefined()
	})

	it('parses --ws-port into a number (including 0 for an ephemeral port)', () => {
		expect(parseServerArgs(['--ws-port', '8787']).wsPort).toBe(8787)
		expect(parseServerArgs(['--ws-port', '0']).wsPort).toBe(0)
	})

	it('throws when --ws-port is non-numeric', () => {
		expect(() => parseServerArgs(['--ws-port', 'abc'])).toThrow(/--ws-port needs a numeric port/)
	})

	it('throws when --ws-port is missing its value', () => {
		expect(() => parseServerArgs(['--ws-port'])).toThrow(/--ws-port needs a value/)
	})

	it('leaves noStdio false when --no-stdio is not given', () => {
		expect(parseServerArgs([]).noStdio).toBe(false)
	})

	it('sets noStdio when --no-stdio is passed alongside --ws-port', () => {
		expect(parseServerArgs(['--ws-port', '8787', '--no-stdio']).noStdio).toBe(true)
	})

	it('throws when --no-stdio is passed without --ws-port (nothing would keep the server listening)', () => {
		expect(() => parseServerArgs(['--no-stdio'])).toThrow(/--no-stdio needs --ws-port/)
	})

	it('defaults out to the given root when only --root is passed', () => {
		expect(parseServerArgs(['--root', '/r']).outDir).toBe('/r')
	})

	it('sets help for --help and -h (and does not require other flags)', () => {
		expect(parseServerArgs(['--help']).help).toBe(true)
		expect(parseServerArgs(['-h']).help).toBe(true)
	})

	it('throws when a flag is missing its value', () => {
		expect(() => parseServerArgs(['--root'])).toThrow(/--root needs a value/)
	})

	it('throws on an unknown argument', () => {
		expect(() => parseServerArgs(['--nope'])).toThrow(/unknown argument "--nope"/)
	})
})
