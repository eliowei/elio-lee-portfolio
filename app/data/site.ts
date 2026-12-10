export const site = {
  name: '李柏偉 Elio Lee',
  title: '前端工程師',
  // 只放確實存在的聯絡方式。TODO: 之後有 Email 再填入。聯絡表單在 /contact。
  email: '',
  github: 'https://github.com/eliowei', // 取自 elioflowra.com 專案頁連結的 repo 擁有者
  linkedin: 'https://www.linkedin.com/in/elio-lee/',
  instagram: 'https://www.instagram.com/z220168722/',
  threads: 'https://www.threads.com/@eliolee0925',
}

// 內頁 <title> 的站名後綴（首頁的標題組法不同，見 pages/index.vue）。
export const pageTitle = (title: string) => `${title} | Elio Lee`

// JSON-LD 的作者。
export const author = { '@type': 'Person', name: '李柏偉', alternateName: 'Elio Lee' } as const

// 標籤文字在 i18n/locales/*.json 的 nav.<key>；分類名稱在 categories.<key>。
export const navLinks = [
  { key: 'projects', to: '/projects' },
  { key: 'experience', to: '/experience' },
  { key: 'blog', to: '/blog' },
  { key: 'contact', to: '/contact' },
]

// 頁尾「法律與信任」。標籤在 legal.<key>；內容在 content/{,en/,ja/}legal/<key>.md。
export const legalLinks = ['privacy', 'terms', 'disclaimer', 'corrections'] as const

export const categories = ['js', 'vue', 'gis', 'case', 'quality'] as const
