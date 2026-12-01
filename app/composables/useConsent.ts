import { requiresConsent } from '~/lib/consent-region'

export type ConsentChoice = 'granted' | 'denied'

export const CONSENT_KEY = 'cookie-consent'
const NOTICE_KEY = 'cookie-notice'

function readStorage(key: string) {
  try { return localStorage.getItem(key) }
  catch { return null } // storage blocked: treat as nothing saved
}

function writeStorage(key: string, value: string) {
  try { localStorage.setItem(key, value) }
  catch { /* the choice still applies for this visit */ }
}

/**
 * Cookie / analytics consent, by region (see lib/consent-region.ts):
 * - Europe, or country unknown: nothing loads until the visitor accepts (accept / decline banner).
 * - Elsewhere: analytics loads straight away and a notice with a single button is shown once.
 * A saved choice (localStorage, per browser) wins over the region, so an earlier "decline" stays declined.
 */
export function useConsent() {
  const nuxtApp = useNuxtApp()
  const choice = useState<ConsentChoice | null>('consent-choice', () => null)
  const mustAsk = useState('consent-must-ask', () => false)
  const noticed = useState('consent-noticed', () => true) // true until we know the notice is still due
  const ready = useState('consent-ready', () => false) // false until storage (and the region) were read on the client
  const asking = useState('consent-asking', () => false) // true while the visitor reopened the banner

  /** Called once by the banner after mount. */
  async function restore() {
    const saved = readStorage(CONSENT_KEY)
    choice.value = saved === 'granted' || saved === 'denied' ? saved : null

    if (choice.value === 'granted') nuxtApp.$analytics.load()
    else if (choice.value === 'denied') nuxtApp.$analytics.discard()
    else {
      try {
        const { country } = await $fetch<{ country: string }>('/api/geo', { timeout: 3000 })
        mustAsk.value = requiresConsent(country)
      }
      catch { mustAsk.value = true }

      if (mustAsk.value) nuxtApp.$analytics.discard()
      else {
        noticed.value = readStorage(NOTICE_KEY) !== null
        nuxtApp.$analytics.load()
      }
    }
    ready.value = true
  }

  function decide(next: ConsentChoice) {
    writeStorage(CONSENT_KEY, next)
    choice.value = next
    asking.value = false
    if (next === 'granted') nuxtApp.$analytics.load()
    else nuxtApp.$analytics.stop()
  }

  function dismiss() {
    writeStorage(NOTICE_KEY, 'seen')
    noticed.value = true
  }

  /** `choice` = accept / decline buttons, `notice` = information only. */
  const mode = computed<'choice' | 'notice' | null>(() => {
    if (!ready.value) return null
    if (asking.value) return 'choice'
    if (choice.value !== null) return null
    if (mustAsk.value) return 'choice'
    return noticed.value ? null : 'notice'
  })

  /** The footer "Cookie settings" button: only for visitors who have, or can make, a choice. */
  const canChoose = computed(() => choice.value !== null || mustAsk.value)
  const reopen = () => { asking.value = true }

  return { mode, canChoose, restore, decide, dismiss, reopen }
}
