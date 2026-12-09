<script setup lang="ts">
// Phone hero ruin: the SVG drawing shows first; the light 3D scene (lib/hero-ruin.ts) is fetched after the page has loaded
// and fades in over it. Stays static with reduced motion, Save-Data, a weak device or no WebGL.
const host = ref<HTMLElement>()
const ready = ref(false)

let scene: { dispose(): void } | undefined
let narrow: MediaQueryList | undefined
let motion: MediaQueryList | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let alive = true
let starting = false

// Looser than the desktop scene's check (Stage.vue): this one is far lighter, and 4 cores is common on phones.
const capable = () => {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } }
  return !nav.connection?.saveData && (nav.deviceMemory ?? 8) >= 4 && (nav.hardwareConcurrency ?? 8) >= 4
}
const wanted = () => alive && !!narrow?.matches && !motion?.matches

function stop() {
  clearTimeout(timer)
  scene?.dispose()
  scene = undefined
  ready.value = false
}
async function start() {
  if (scene || starting || !wanted() || !capable()) return
  starting = true
  try {
    const { createHeroRuin } = await import('~/lib/hero-ruin')
    if (wanted() && host.value) {
      scene = createHeroRuin(host.value, stop)
      ready.value = true
    }
  } catch (err) {
    console.warn('[HeroRuin] WebGL unavailable, showing the static drawing.', err)
  } finally {
    starting = false
  }
}
// Wait out the opening animation, so loading three.js does not stutter it.
const schedule = () => { clearTimeout(timer); timer = setTimeout(start, 1800) }
const sync = () => (wanted() ? schedule() : stop())

onMounted(() => {
  narrow = matchMedia('(max-width: 767px)')
  motion = matchMedia('(prefers-reduced-motion: reduce)')
  narrow.addEventListener('change', sync)
  motion.addEventListener('change', sync)
  if (document.readyState === 'complete') sync()
  else window.addEventListener('load', sync, { once: true })
})
onBeforeUnmount(() => {
  alive = false
  window.removeEventListener('load', sync)
  narrow?.removeEventListener('change', sync)
  motion?.removeEventListener('change', sync)
  stop()
})
</script>

<template>
  <div class="relative h-72" aria-hidden="true">
    <SpaceMonument class="mx-auto h-full w-auto max-w-full transition-opacity duration-700 motion-reduce:transition-none" :class="{ 'opacity-0': ready }" />
    <div ref="host" class="pointer-events-auto absolute inset-0 transition-opacity duration-700 motion-reduce:transition-none" :class="ready ? 'opacity-100' : 'opacity-0'" />
  </div>
</template>
