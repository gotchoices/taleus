import { Database } from '@quereus/quereus'

import {
	canonicalEdgeLeaf,
	equivocationRule,
	makeNonce,
	MemberTypes,
	recordDigest,
	RECORD_DIGEST_DOMAIN,
	valuesRoot as valuesRootOf,
	votersRoot,
	linksRoot as linksRootOf,
	type ConsensusMethod,
	type DependentMember,
	type EdgeLeafTerms,
	type LinkLeaf,
	type ParamValue,
	type SignatureType,
} from 'tallynet'

import { generateKeyPair } from '../crypto/index.js'
import { publicKeyText, toText } from './digest.js'
import { registerCrypto, row } from '../store/strand.js'

/**
 * The load-bearing guarantee the whole settlement chain rests on: the bytes TallyNet computes
 * OFF-database (`votersRoot` / `valuesRoot` / `linksRoot` / `recordDigest`) are byte-for-byte what a
 * real Quereus database rebuilds with its own crypto plugin (`set_commit(...)` / `digest(...)`). If
 * they differ by one byte, the tally schema (`9.152-schema-voter-set-settlement`) and the lift's
 * voters sign different values and every finalize silently fails. This is the gate `9.152` relies on.
 *
 * It lives in `taleus-core` because this package already runs a real Quereus DB (`registerCrypto` + the
 * `@optimystic/quereus-plugin-crypto` scalars; see `src/store/functions.test.ts`). `tallynet` has no DB
 * and must stay DB-free, so the parity test imports tallynet's pure commitments/digest helpers (via
 * `from 'tallynet'`) and recomputes the same bytes through the database the schema will use.
 *
 * ── The `set_commit` SQL calling convention this test pins (a real finding for `9.152`) ──────────────
 * The plugin registers `set_commit(leaves_json)` as a ONE-argument scalar that demands a JSON **TEXT**
 * array of `{ name, value, salt }` leaves (it throws "expected a JSON TEXT array" on anything else).
 * Quereus's own `json_array` / `json_object` / `json_group_array` return **native** JSON values, NOT
 * text, so `set_commit(json_array(...))` FAILS — the native value must be serialized first with
 * `cast(... as text)` (or `json_quote(...)`). `9.152`'s schema MUST cast its recomputed leaf set to TEXT
 * before calling `set_commit`; the SQL shapes below are the exact ones it can copy.
 */

/* ── sample inputs (vary voter count, leg count, rule-set values, and face) ────────────────────────── */

interface Sample {
	label: string
	/** The `V`-member keys whose set `votersRoot` commits to. */
	voterKeys: string[]
	/** An extra `P`-only member (NOT a voter) to prove `recordDigest`'s voter filter excludes it. */
	extraParticipantKey?: string
	/** The route legs whose settlement terms `linksRoot` commits to; empty → a record with `linksRoot` = ''. */
	links: LinkLeaf[]
	method: ConsensusMethod
	/** The lift rule set's CID (any CID-shaped literal — parity binds the text, not the document). */
	ruleSet: string
	/** The proposer's parameter values `valuesRoot` commits to (every `ParamValue` wire shape is sampled). */
	ruleSetValues: Record<string, ParamValue | ParamValue[]>
	transactionCode: string
	sessionCode: string
}

/** One link leaf built the way the Taleus layer builds it: nonce name, canonical terms value, per-link salt. */
function linkLeaf(sessionCode: string, linkId: string, terms: EdgeLeafTerms, saltSeed: number): LinkLeaf {
	return { nonce: makeNonce(sessionCode, linkId), terms, salt: toText(new Uint8Array(16).fill(saltSeed)) }
}

const DEFAULT_METHOD: ConsensusMethod = { weighting: 'distinct-voter', thresholdNum: 1, thresholdDen: 2 }
const TWO_THIRDS: ConsensusMethod = { weighting: 'distinct-voter', thresholdNum: 2, thresholdDen: 3, equivocation: 'neither' }

/** Build the sample set once, with genuine base64url ed25519 keys (the real voter-key shape). */
function buildSamples(): Sample[] {
	const key = () => publicKeyText(generateKeyPair().publicKey)
	const [v1, v2, v3, p1] = [key(), key(), key(), key()]
	const terms = (issuer: 'S' | 'F', units: string): EdgeLeafTerms => ({ issuer, units, date: '2026-07-13', expiry: '2026-07-20' })

	return [
		{
			label: '1 voter, 1 leg, empty value map',
			voterKeys: [v1],
			links: [linkLeaf('sc-aaaa', 'link-1', terms('F', '1500'), 1)],
			method: DEFAULT_METHOD,
			ruleSet: 'bafkreigh2akiscaildcdqe4v0ns3cgqj6tjqf3hqgbpqjq2v7c4qk3q7xa',
			ruleSetValues: {},
			transactionCode: 'tx-aaaa',
			sessionCode: 'sc-aaaa',
		},
		{
			label: '3 voters, 2 legs, integer + ratio values',
			voterKeys: [v1, v2, v3],
			links: [
				linkLeaf('sc-bbbb', 'link-1', terms('F', '1500'), 2),
				linkLeaf('sc-bbbb', 'link-2', terms('S', '900'), 3),
			],
			method: TWO_THIRDS,
			ruleSet: 'bafkreibsamplebsamplebsamplebsamplebsamplebsamplebsample0001',
			ruleSetValues: { expiry: 60000, step: 2000, feeRatio: [1, 2] },
			transactionCode: 'tx-bbbb',
			sessionCode: 'sc-bbbb',
		},
		{
			label: '1 voter + 1 participant-only member, 1 leg (voter filter), member-set value',
			voterKeys: [v2],
			extraParticipantKey: p1,
			links: [linkLeaf('sc-cccc', 'link-1', terms('S', '42'), 4)],
			method: DEFAULT_METHOD,
			ruleSet: 'bafkreicsampleccsampleccsampleccsampleccsampleccsamplecc0002',
			ruleSetValues: { voter: ['a', 'b'] },
			transactionCode: 'tx-cccc',
			sessionCode: 'sc-cccc',
		},
		{
			label: '3 voters, no legs (linksRoot empty), explicit neither equivocation, hop per-position values',
			voterKeys: [v1, v2, v3],
			links: [],
			method: { weighting: 'distinct-voter', thresholdNum: 1, thresholdDen: 2, equivocation: 'neither' },
			ruleSet: 'bafkreidsampleddsampleddsampleddsampleddsampleddsampledd0003',
			ruleSetValues: { hopFee: [10, 20, 30], enabled: true, label: 'x' },
			transactionCode: 'tx-dddd',
			sessionCode: 'sc-dddd',
		},
	]
}

const SAMPLES = buildSamples()
const FACES: SignatureType[] = ['P', 'NP', 'C', 'NC']

/* ── the database side: recompute the same bytes the schema will, through a real Quereus DB ───────── */

/** The members a sample's record carries: one `V` member per voter key, plus the optional `P`-only member. */
function membersOf(sample: Sample): DependentMember[] {
	const voters: DependentMember[] = sample.voterKeys.map((key) => ({ types: [MemberTypes.voter], address: { key } }))
	return sample.extraParticipantKey
		? [{ types: [MemberTypes.participant], address: { key: sample.extraParticipantKey } }, ...voters]
		: voters
}

/** A salted-leaf set as `set_commit` reads it. */
interface Leaf { name: string; value: string; salt: string }

const voterLeaves = (voterKeys: readonly string[]): Leaf[] => voterKeys.map((key) => ({ name: key, value: key, salt: key }))
const linkLeaves = (links: readonly LinkLeaf[]): Leaf[] => links.map((l) => ({ name: l.nonce, value: canonicalEdgeLeaf(l.terms), salt: l.salt }))

/**
 * The value leaves `valuesRoot` commits to: one per parameter, `value` = `JSON.stringify` of the wire
 * value, `salt` = base64url(utf8(name)) — NOT the raw name: `set_commit` base64url-DECODES a string
 * salt, and an arbitrary parameter name is not canonical base64url (tallynet commitments.ts).
 */
const valueLeaves = (values: Record<string, ParamValue | ParamValue[]>): Leaf[] =>
	Object.entries(values).map(([name, value]) => ({
		name,
		value: JSON.stringify(value),
		salt: toText(new TextEncoder().encode(name)),
	}))

/**
 * The database `valuesRoot` recompute. UNLIKE voters/links, the value leaves must NOT be built with the
 * `json_object('value', ?)` convention `dbSetCommit` uses: Quereus coerces a numeric/boolean/JSON-looking
 * TEXT argument back to a native JSON value (`'60000'` → integer 60000, `'[1,2]'` → array `[1,2]`,
 * `'true'` → boolean), so `set_commit` would frame the leaf value as TAG_INT / TAG_JSON / TAG_BOOL — but
 * production `valuesRoot` commits `JSON.stringify(value)` VERBATIM as text (TAG_TEXT). To reproduce
 * production byte-for-byte the leaves array is built in JS — each value already a quoted JSON string —
 * and handed to `set_commit` as one TEXT argument. (NOTE: this is the shape any FUTURE SQL disclosure
 * path that re-derives `valuesRoot` must use; the schema today stores `valuesRoot` as a disclosed column
 * and never re-derives it, so no production SQL site recomputes it yet — see tallynet commitments.ts.)
 * The empty map is `set_commit('[]')` — a real root over zero leaves, no `''` sentinel.
 */
async function dbValuesRoot(db: Database, values: Record<string, ParamValue | ParamValue[]>): Promise<string> {
	const r = await row<{ root: string }>(db, `select set_commit(?) as root`, [JSON.stringify(valueLeaves(values))])
	return r!.root
}

/**
 * The database root over `leaves`, built the way `9.152`'s schema will: a `json_object` per leaf inside a
 * `json_array`, CAST to TEXT (the plugin rejects a native JSON value), then `set_commit`. `set_commit`
 * sorts leaf digests internally, so the array order is irrelevant. An EMPTY leaf set is a bare
 * `json_array()` — a real root over zero leaves, the empty-value-map case.
 */
async function dbSetCommit(db: Database, leaves: readonly Leaf[]): Promise<string> {
	const objects = leaves.map(() => "json_object('name', ?, 'value', ?, 'salt', ?)").join(', ')
	const params = leaves.flatMap((l) => [l.name, l.value, l.salt])
	const r = await row<{ root: string }>(db, `select set_commit(cast(json_array(${objects}) as text)) as root`, params)
	return r!.root
}

/**
 * The database `votersRoot` recomputed the way the schema reconstructs it from a stored `VoterKeys`
 * column (a JSON array of keys): `json_each` over the array, one `name=value=salt=key` leaf per key,
 * aggregated with `json_group_array`, CAST to TEXT, then `set_commit`. Pinned so `9.152` has the exact
 * column-recompute SQL it needs.
 */
async function dbVotersRootFromColumn(db: Database, voterKeys: readonly string[]): Promise<string> {
	const sql =
		'select set_commit(cast((select json_group_array(json_object(' +
		"'name', k.value, 'value', k.value, 'salt', k.value)) from json_each(?) k) as text)) as root"
	const r = await row<{ root: string }>(db, sql, [JSON.stringify(voterKeys)])
	return r!.root
}

/** The database `digest` over the exact preimage field list, each field bound with its natural affinity. */
async function dbDigest(db: Database, fields: readonly (string | number | null)[]): Promise<string> {
	const placeholders = fields.map(() => '?').join(', ')
	const r = await row<{ d: string }>(db, `select digest(${placeholders}) as d`, fields as unknown[])
	return r!.d
}

/**
 * The 12-field record preimage, in the one canonical order `recordDigest` uses. `thresholdNum` /
 * `thresholdDen` (indexes 5/6) stay JS `number`s so Quereus gives them INTEGER affinity; every other
 * field is TEXT. `ruleSet` + `valuesRoot` sit between `equivocation` and `votersRoot`.
 */
function preimageFields(sample: Sample, kind: SignatureType, valuesRootText: string, votersRootText: string, linksRootText: string): (string | number)[] {
	return [
		RECORD_DIGEST_DOMAIN,
		kind,
		sample.transactionCode,
		sample.sessionCode,
		sample.method.weighting,
		sample.method.thresholdNum,
		sample.method.thresholdDen,
		equivocationRule(sample.method),
		sample.ruleSet,
		valuesRootText,
		votersRootText,
		linksRootText,
	]
}

/** The digest-covered record core for a sample (what `recordDigest` reads). */
function recordOf(sample: Sample, linksRootText: string) {
	return {
		transactionCode: sample.transactionCode,
		sessionCode: sample.sessionCode,
		topology: { members: membersOf(sample), links: {} },
		method: sample.method,
		ruleSet: sample.ruleSet,
		ruleSetValues: sample.ruleSetValues,
		linksRoot: linksRootText,
	}
}

/* ── the gate ─────────────────────────────────────────────────────────────────────────────────────── */

describe('digest parity: TallyNet off-database bytes equal the tally database', () => {
	let db: Database

	beforeAll(async () => {
		db = new Database()
		await registerCrypto(db)
	})

	describe.each(SAMPLES)('$label', (sample) => {
		const tsVotersRoot = votersRoot(sample.voterKeys)
		const tsValuesRoot = valuesRootOf(sample.ruleSetValues)
		const tsLinksRoot = sample.links.length > 0 ? linksRootOf(sample.links) : ''

		it('votersRoot equals the database set_commit over the voter leaves', async () => {
			await expect(dbSetCommit(db, voterLeaves(sample.voterKeys))).resolves.toBe(tsVotersRoot)
		})

		it('votersRoot equals the schema’s VoterKeys-column recompute form', async () => {
			// The json_each / json_group_array / cast-to-text shape 9.152 reconstructs votersRoot with.
			await expect(dbVotersRootFromColumn(db, sample.voterKeys)).resolves.toBe(tsVotersRoot)
		})

		it('valuesRoot equals the database set_commit over the value leaves (incl. the empty map)', async () => {
			// The empty map is a real root over zero leaves, never a '' sentinel. Values go through
			// dbValuesRoot (NOT dbSetCommit) because Quereus json_object coerces numeric/bool/JSON TEXT.
			await expect(dbValuesRoot(db, sample.ruleSetValues)).resolves.toBe(tsValuesRoot)
		})

		if (sample.links.length > 0) {
			it('linksRoot equals the database set_commit over the link leaves', async () => {
				await expect(dbSetCommit(db, linkLeaves(sample.links))).resolves.toBe(tsLinksRoot)
			})
		}

		it.each(FACES)('recordDigest(%s) equals the database digest over the 12 preimage fields', async (kind) => {
			const tsDigest = toText(recordDigest(kind, recordOf(sample, tsLinksRoot)))
			const dbD = await dbDigest(db, preimageFields(sample, kind, tsValuesRoot, tsVotersRoot, tsLinksRoot))
			expect(dbD).toBe(tsDigest)
		})
	})

	/* ── guards: the parity would break silently if either of these regressed ─────────────────────── */

	it('a threshold bound as TEXT instead of INTEGER yields a different digest (affinity drift is caught)', async () => {
		// recordDigest binds thresholds as numbers (INTEGER affinity → TAG_INT). If the schema ever bound
		// them as text they would frame as TAG_TEXT and every signature would silently fail to verify.
		const sample = SAMPLES[1]
		const kind: SignatureType = 'C'
		const linksRootText = linksRootOf(sample.links)
		const correct = preimageFields(sample, kind, valuesRootOf(sample.ruleSetValues), votersRoot(sample.voterKeys), linksRootText)
		const drifted = correct.map((f, i) => (i === 5 || i === 6 ? String(f) : f)) // thresholds → text
		const [correctDigest, driftedDigest] = await Promise.all([dbDigest(db, correct), dbDigest(db, drifted)])
		expect(correctDigest).toBe(toText(recordDigest(kind, recordOf(sample, linksRootText))))
		expect(driftedDigest).not.toBe(correctDigest)
	})

	it('each face signs distinct bytes (the kind is bound into the preimage)', () => {
		// Not parity per se, but the type-substitution defence the parity must preserve: a P relabelled NP,
		// or a C relabelled NC, must not collide.
		const sample = SAMPLES[0]
		const record = recordOf(sample, linksRootOf(sample.links))
		const digests = FACES.map((face) => toText(recordDigest(face, record)))
		expect(new Set(digests).size).toBe(FACES.length)
	})

	it('set_commit rejects a native JSON value (why 9.152 must cast to text)', async () => {
		// Pins the finding: json_array(...) is a native JSON value, and set_commit demands TEXT. This is the
		// exact failure 9.152 would hit if its schema passed json_array/json_group_array without a cast.
		await expect(
			row(db, "select set_commit(json_array(json_object('name','a','value','a','salt','YQ'))) as root"),
		).rejects.toThrow(/JSON TEXT array/)
	})
})
