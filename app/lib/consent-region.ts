// 分析 Cookie 要先取得同意的地區：歐盟 27 國（含使用獨立代碼的海外領地）、冰島、列支敦斯登、挪威、英國、瑞士。
const CONSENT_COUNTRIES = new Set((
  'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE '
  + 'AX GF GP MF MQ RE YT IS LI NO GB CH'
).split(' '))

/** 讀不到國家（本機開發、查詢失敗）時一律當成需要同意。 */
export function requiresConsent(country: string): boolean {
  return !/^[A-Z]{2}$/.test(country) || CONSENT_COUNTRIES.has(country)
}
