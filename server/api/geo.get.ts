// 訪客所在國家（Vercel 依 IP 判斷後附在請求標頭），只用來決定分析 Cookie 要不要先詢問（useConsent）。
export default defineEventHandler((event) => {
  setHeader(event, 'cache-control', 'no-store') // 不能快取，否則下一位訪客會拿到別人的國家
  return { country: getHeader(event, 'x-vercel-ip-country') ?? '' }
})
