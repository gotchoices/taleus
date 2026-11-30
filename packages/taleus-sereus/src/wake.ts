/**
 * Wake every tally strand the node has hibernated.
 *
 * A phone hibernates its strands when the app goes to the background (cadre-client's lifecycle
 * runner calls `hibernateAll`), and nothing wakes them when it returns: a strand wakes on use or on
 * a push, and the tally list reads cached summaries. A hibernated strand has no network node, so a
 * partner's acts cannot reach this phone while the app sits open. The app calls this on its return
 * to the foreground, so its tallies are live for as long as it is.
 */
import type { CadreNode } from '@serfab/cadre-core'

/** What waking needs of the node. */
export type WakingNode = Pick<CadreNode, 'getStrands' | 'wakeStrand'>

/** Wake the hibernated strands one after another; returns the ids woken. A failure is logged and the rest still wake. */
export async function wakeTallies(node: WakingNode): Promise<string[]> {
	const woken: string[] = []
	for (const [strandId, strand] of node.getStrands()) {
		if (strand.status !== 'hibernating' && strand.status !== 'idle') continue
		try {
			await node.wakeStrand(strandId)
			woken.push(strandId)
		} catch (error) {
			console.warn(`taleus-sereus: waking ${strandId} failed; reading it will try again:`, error)
		}
	}
	return woken
}
