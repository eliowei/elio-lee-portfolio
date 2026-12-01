// Custom events, pushed to the GTM dataLayer as `{ event, ...params }` so the "Custom Event" trigger in GTM matches
// them by name (a `gtag('event')` call would NOT match it). The analytics plugin decides whether an event is sent,
// queued or dropped (see useConsent). Never put personal data in params: no name, email or message text.
export type AnalyticsEvent
  = | 'project_view' | 'project_demo_click' | 'project_github_click'
    | 'note_click' | 'note_read' | 'note_search'
    | 'contact_click' | 'contact_form_open' | 'contact_submit' | 'contact_submit_error'
    | 'social_click' | 'language_change'

export function useAnalytics() {
  const nuxtApp = useNuxtApp()
  const { locale } = useI18n()

  function track(event: AnalyticsEvent, params: Record<string, string | number> = {}) {
    if (!import.meta.client) return
    nuxtApp.$analytics.push({ event, locale: locale.value, ...params })
  }

  /** `/en/blog/js-event-loop` → `js-event-loop` */
  const slugOf = (path: string) => path.split('/').filter(Boolean).pop() ?? path

  return { track, slugOf }
}
