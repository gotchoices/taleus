import { Linking } from 'react-native'
import type { LinkingOptions } from '@react-navigation/native'

import { routableLink } from '../data/inviteLink'
import { setLocale } from '../i18n'
import { setVariant, variantFromUrl } from '../mock/variant'
import type { OnboardingParams, TabParams } from './routes'

/**
 * Deep links and universal links, per `design/specs/mobile/navigation.md`.
 *
 * `taleus://screen/<Route>[/<id>]` is the internal and scenario-capture form;
 * `https://sereus.org/taleus/invite/#<token>` is the universal link (`data/inviteLink.ts`); the
 * earlier path form `https://sereus.org/taleus/invite/<token>` still opens.
 *
 * `getInitialURL` and `subscribe` are overridden only so the non-navigation
 * parameters — `variant`, `locale` — are applied *before* a screen mounts and
 * asks for data. Doing it in an effect would race the first load.
 */
export const linking: LinkingOptions<TabParams & OnboardingParams> = {
	prefixes: ['taleus://', 'https://sereus.org'],
	config: {
		screens: {
			// First run is a real destination, not just a state the gate falls into.
			// Without these, a link to an onboarding screen matched nothing and the
			// party landed on whatever the stack's initial route happened to be.
			Welcome: 'screen/Welcome',
			ChooseName: 'screen/ChooseName',
			Tallies: {
				// A link straight to a tally lands with the list beneath it, so back
				// goes somewhere sensible rather than out of the app.
				initialRouteName: 'TallyList',
				screens: {
					TallyList: 'screen/TallyList',
					TallyView: 'screen/TallyView/:tallyId',
					TallyHistory: 'screen/TallyHistory/:tallyId',
					EntryDetail: 'screen/EntryDetail/:tallyId/:entryId',
					TallyTerms: 'screen/TallyTerms/:tallyId',
					Agreement: 'screen/Agreement/:agreementId/:tallyId?',
					CreateInvitation: 'screen/CreateInvitation',
					ReviewOffer: 'screen/ReviewOffer/:tallyId',
					Scan: 'screen/Scan',
					PayPartner: 'screen/PayPartner/:tallyId',
					CreateRequest: 'screen/CreateRequest/:tallyId',
					RequestView: 'screen/RequestView/:requestId',
					CloseTally: 'screen/CloseTally/:tallyId',
					// Three ways in: the scenario/deep-link form, the universal link a
					// person is actually sent, and `taleus://invite/<token>`, which the
					// web page's "Open it" launches (`navigation.md` § Deep Links).
					ReviewInvitation: {
						path: 'screen/ReviewInvitation/:token',
						alias: ['/taleus/invite/:token', 'invite/:token'],
					},
				},
			},
			AttentionTab: {
				initialRouteName: 'Attention',
				screens: {
					Attention: 'screen/Attention',
					AttentionHistory: 'screen/AttentionHistory',
				},
			},
			PositionTab: {
				initialRouteName: 'Position',
				screens: {
					Position: 'screen/Position',
					ExchangeRates: 'screen/ExchangeRates',
				},
			},
			SettingsTab: {
				// Same reason as the tallies stack: a link to one counterparty's
				// disclosure lands with the profile beneath it.
				initialRouteName: 'Settings',
				screens: {
					Settings: 'screen/Settings',
					Profile: 'screen/Profile',
					DisclosureView: 'screen/DisclosureView/:tallyId',
					StandingInvitation: 'screen/StandingInvitation',
					Notifications: 'screen/Notifications',
					Cadre: 'screen/Cadre',
					RecoverySetup: 'screen/RecoverySetup',
					TrustedPublishers: 'screen/TrustedPublishers',
				},
			},
		},
	},
	getInitialURL: applyLaunchParams,
	subscribe(listener) {
		const sub = Linking.addEventListener('url', ({ url }) => {
			const routable = routableLink(url)
			consume(routable)
			arriving?.(routable)
			listener(routable)
		})
		return () => sub.remove()
	},
}

/**
 * The launch URL, read and applied once.
 *
 * This has to happen *before* anything reads data, because `?variant=` decides
 * which fixtures answer. The navigation container asks for the initial URL only
 * after it mounts, by which time the session has already read the party — so the
 * session applies the launch parameters first and the container reuses the
 * result.
 */
let launched: string | null | undefined

export async function applyLaunchParams(): Promise<string | null> {
	if (launched === undefined) {
		const initial = await Linking.getInitialURL()
		launched = consume(initial ? routableLink(initial) : null)
	}
	return launched
}

/**
 * Every link that arrives while running, after its parameters are applied.
 *
 * The session needs this because a link can change who the party is — the mock
 * variant decides whether an identity exists — and a link that arrives during
 * first run has nowhere to land until first run is over.
 */
let arriving: ((url: string) => void) | undefined

export function whenLinkArrives(handler: (url: string) => void): void {
	arriving = handler
}

/** The launch URL, once `applyLaunchParams` has run. */
export function launchUrl(): string | null {
	return launched ?? null
}

/** Applies the parameters that are not navigation, and returns the URL unchanged. */
function consume(url: string | null): string | null {
	if (!url) {
		return url
	}
	const variant = variantFromUrl(url)
	if (variant) {
		setVariant(variant)
	}
	const locale = /[?&]locale=([^&]+)/.exec(url)
	if (locale) {
		setLocale(decodeURIComponent(locale[1]))
	}
	return url
}
