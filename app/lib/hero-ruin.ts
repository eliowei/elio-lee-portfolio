// Phone hero: only the ruin, turning slowly. Same blocks and isometric view as the SVG drawing (Monument.vue), so the swap
// is quiet. No lights (face shading is baked into vertex colours), transparent ground, 30 fps, stops when off screen.
import {
  BoxGeometry, BufferAttribute, Color, EdgesGeometry, Group, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, Mesh,
  MeshBasicMaterial, OrthographicCamera, PlaneGeometry, Scene, Vector3, WebGLRenderer,
} from 'three'
import { SIGNAL } from './palette'
import { GATE, hash, RUIN_LEVELS, ruinBlocks } from './ruin'
import type { Block } from './ruin'

const FACE = [0.62, 0.62, 1.15, 0.5, 0.85, 0.7] // +x, −x, +y, −y, +z, −z (the three seen ones match Monument.vue)
const SWAY = 0.45 // rad either side
const FRAME = 1000 / 30

export function createHeroRuin(host: HTMLElement, onLost: () => void) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
  const canvas = renderer.domElement
  // pan-y: vertical swipes still scroll the page, horizontal ones turn the ruin
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:pan-y'
  host.appendChild(canvas)

  const disposables: { dispose(): void }[] = []
  const track = <T extends { dispose(): void }>(o: T): T => (disposables.push(o), o)

  const scene = new Scene()
  const ruin = new Group()
  scene.add(ruin)

  const blockGeo = track(new BoxGeometry(0.96, 0.96, 0.96))
  const shades = new Float32Array(24 * 3)
  FACE.forEach((k, face) => shades.fill(k ** 2.2, face * 12, face * 12 + 12)) // 4 vertices × rgb per face
  blockGeo.setAttribute('color', new BufferAttribute(shades, 3))
  const stone = track(new MeshBasicMaterial({ vertexColors: true }))
  const tone = (b: Block) => {
    const v = Math.round(58 + (117 - 58) * ((b.y / (RUIN_LEVELS + 2)) * 0.8 + hash(b.x, b.z, b.y) * 0.25))
    return new Color(`rgb(${v}, ${v + 3}, ${v + 9})`)
  }
  const centre = (b: Block) => new Vector3(b.x, b.y + 0.5, b.z)

  const { solid, fragments } = ruinBlocks()
  const masonry = [...solid, ...GATE]
  const mesh = new InstancedMesh(blockGeo, stone, masonry.length)
  const m4 = new Matrix4()
  masonry.forEach((b, i) => {
    mesh.setMatrixAt(i, m4.makeTranslation(centre(b)))
    mesh.setColorAt(i, tone(b))
  })
  ruin.add(mesh)

  const signal = track(new MeshBasicMaterial({ color: SIGNAL }))
  const plane = (w: number, h: number, x: number, y: number, z: number, mat = signal) => {
    const p = new Mesh(track(new PlaneGeometry(w, h)), mat)
    p.position.set(x, y, z)
    ruin.add(p)
    return p
  }
  for (const b of solid.filter(s => s.glyph)) plane(0.28, 0.94, b.x, b.y + 1.001, b.z).rotation.x = -Math.PI / 2
  // The door: dark recess at the back of the opening, orange outline on its front face.
  const L = RUIN_LEVELS
  plane(3, 3, 0, L + 1.5, -1.4, track(new MeshBasicMaterial({ color: '#3A1A0E' })))
  for (const [x, y, w, h] of [[0, 3, 3.08, 0.08], [0, 0, 3.08, 0.08], [-1.5, 1.5, 0.08, 3], [1.5, 1.5, 0.08, 3]]) plane(w!, h!, x!, L + y!, 0.5)

  const edges = track(new EdgesGeometry(blockGeo))
  const outline = track(new LineBasicMaterial({ color: SIGNAL }))
  const drifting = fragments.map((f) => {
    const m = new InstancedMesh(blockGeo, stone, 1) // instanced so it shares the shader with the masonry
    m.setMatrixAt(0, m4.identity())
    m.setColorAt(0, tone(f))
    m.position.copy(centre(f))
    m.rotation.set(f.rx, f.ry, 0)
    if (f.decoded) m.add(new LineSegments(edges, outline))
    ruin.add(m)
    return { m, y: m.position.y, f }
  })

  // Isometric camera, framed once around everything the sway can bring into view.
  const camera = new OrthographicCamera()
  camera.position.set(1, 1, 1).multiplyScalar(40)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const box = { l: 0, r: 0, b: 0, t: 0 }
  const points = [...masonry, ...fragments].map(centre)
  const up = new Vector3(0, 1, 0)
  for (const a of [-SWAY, 0, SWAY]) {
    for (const p of points) {
      const v = p.clone().applyAxisAngle(up, a).applyMatrix4(camera.matrixWorldInverse)
      box.l = Math.min(box.l, v.x); box.r = Math.max(box.r, v.x)
      box.b = Math.min(box.b, v.y); box.t = Math.max(box.t, v.y)
    }
  }

  function resize() {
    const w = host.clientWidth
    const h = host.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    const halfH = Math.max((box.t - box.b) / 2 + 0.9, ((box.r - box.l) / 2 + 0.9) * (h / w))
    const [cx, cy] = [(box.l + box.r) / 2, (box.b + box.t) / 2]
    camera.left = cx - halfH * (w / h); camera.right = cx + halfH * (w / h)
    camera.bottom = cy - halfH; camera.top = cy + halfH
    camera.updateProjectionMatrix()
    renderer.render(scene, camera)
  }

  let raf = 0
  let last = 0
  let clock = 0 // seconds of animation actually shown
  let drag = 0
  let dragFrom: number | null = null
  function tick(now: number) {
    raf = requestAnimationFrame(tick)
    if (now - last < FRAME - 2) return
    clock += Math.min(now - last, 100) / 1000
    last = now
    if (dragFrom === null) drag *= 0.95 // ease back after a swipe
    ruin.rotation.y = Math.sin(clock * 0.35) * SWAY * 0.6 + drag
    for (const { m, y, f } of drifting) m.position.y = y + Math.sin(clock * 0.7 + f.phase) * (0.1 + f.rank * 0.25)
    renderer.render(scene, camera)
  }

  const observer = new IntersectionObserver(([entry]) => {
    cancelAnimationFrame(raf)
    if (entry?.isIntersecting) raf = requestAnimationFrame(tick)
  })
  const resizer = new ResizeObserver(resize)
  let x0 = 0
  const down = (e: PointerEvent) => { dragFrom = drag; x0 = e.clientX; canvas.setPointerCapture(e.pointerId) }
  const move = (e: PointerEvent) => { if (dragFrom !== null) drag = Math.max(-SWAY, Math.min(SWAY, dragFrom + (e.clientX - x0) / 200)) }
  const release = () => { dragFrom = null }
  const lost = (e: Event) => { e.preventDefault(); onLost() }
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('pointerup', release)
  canvas.addEventListener('pointercancel', release)
  canvas.addEventListener('webglcontextlost', lost)
  resize()
  observer.observe(host)
  resizer.observe(host)

  return {
    dispose() {
      cancelAnimationFrame(raf)
      observer.disconnect()
      resizer.disconnect()
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', release)
      canvas.removeEventListener('pointercancel', release)
      canvas.removeEventListener('webglcontextlost', lost)
      for (const d of disposables) d.dispose()
      scene.traverse((o) => { if (o instanceof InstancedMesh) o.dispose() })
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
