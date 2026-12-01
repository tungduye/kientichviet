export const KITI_POSES = [
  "default",
  "hold",
  "wave",
  "guide",
  "think",
  "ponder",
  "cheer",
  "jump",
  "done",
  "approve",
  "love",
  "surprised",
  "gasp",
  "giggle",
  "fluster",
  "build",
  "processing",
  "working",
  "reading",
  "idea",
  "error",
  "announce",
  "look-down",
  "bow",
  "flag",
  "magnify",
  "hips",
] as const

export type KitiPose = (typeof KITI_POSES)[number]

/** How the whole sprite moves while a pose is shown. */
export type KitiMotion = "breathe" | "wave" | "nod" | "hop" | "sway" | "work" | "shake" | "dip"

export const KITI_POSE_MOTION: Record<KitiPose, KitiMotion> = {
  default: "breathe",
  hold: "breathe",
  wave: "wave",
  guide: "nod",
  think: "sway",
  ponder: "sway",
  cheer: "hop",
  jump: "hop",
  done: "hop",
  approve: "nod",
  love: "hop",
  surprised: "shake",
  gasp: "shake",
  giggle: "breathe",
  fluster: "sway",
  build: "work",
  processing: "work",
  working: "work",
  reading: "breathe",
  idea: "nod",
  error: "shake",
  announce: "nod",
  "look-down": "nod",
  bow: "dip",
  flag: "wave",
  magnify: "sway",
  hips: "breathe",
}

export type KitiEvent =
  | "welcome"
  | "product-hover"
  | "variant-select"
  | "add-to-cart"
  | "cart-empty"
  | "form-error"
  | "order-success"
  | "review-sent"
  | "newsletter"
  | "audio-play"
  | "ar-open"
  | "ar-found"
  | "ar-lost"
  | "coming-soon"
  | "not-found"
  | "heritage"
  | "scroll-hint"
  | "chat-error"
  | "scroll-end"
  | "kiti-tap"

export interface KitiReaction {
  pose: KitiPose
  duration: number
  then?: { pose: KitiPose; duration: number }
}

export const KITI_REACTIONS: Record<KitiEvent, KitiReaction> = {
  welcome: { pose: "wave", duration: 3600 },
  "product-hover": { pose: "magnify", duration: 2500 },
  "variant-select": { pose: "approve", duration: 2200 },
  "add-to-cart": { pose: "cheer", duration: 2400 },
  "cart-empty": { pose: "think", duration: 3600 },
  "form-error": { pose: "error", duration: 3400 },
  "order-success": { pose: "done", duration: 3100, then: { pose: "bow", duration: 2200 } },
  "review-sent": { pose: "love", duration: 3100 },
  newsletter: { pose: "announce", duration: 3100 },
  "audio-play": { pose: "reading", duration: 5600 },
  "ar-open": { pose: "magnify", duration: 3400 },
  "ar-found": { pose: "jump", duration: 2500 },
  "ar-lost": { pose: "surprised", duration: 2500 },
  "coming-soon": { pose: "giggle", duration: 3600 },
  "not-found": { pose: "gasp", duration: 3600, then: { pose: "ponder", duration: 3400 } },
  heritage: { pose: "flag", duration: 3600 },
  "scroll-hint": { pose: "look-down", duration: 3400 },
  "chat-error": { pose: "error", duration: 3400 },
  "scroll-end": { pose: "guide", duration: 3000 },
  "kiti-tap": { pose: "jump", duration: 2500 },
}

export const KITI_EVENT_NAME = "ktv-kiti"

export function emitKiti(event: KitiEvent) {
  if (typeof window === "undefined") return
  // Defer one tick so a page that emits on mount still reaches KiTi,
  // whose listener is attached by a later effect in the same commit.
  window.setTimeout(() => {
    window.dispatchEvent(new CustomEvent<KitiEvent>(KITI_EVENT_NAME, { detail: event }))
  }, 0)
}

/** Idle poses that blink: a closed-eye overlay drawn from KiTi's own art. */
export const KITI_BLINK_POSES: ReadonlySet<KitiPose> = new Set<KitiPose>([
  "default",
  "hold",
  "idea",
  "flag",
  "approve",
  "error",
])

export function kitiBlinkSrc(pose: KitiPose) {
  return `/images/kiti/blink/${pose}.webp`
}

export function kitiPoseSrc(file: string) {
  return `/images/kiti/poses/${file}.webp`
}

/** Poses KiTi uses most, fetched once the page is idle. Others load on demand. */
export const KITI_WARM_POSES: KitiPose[] = [
  "wave",
  "guide",
  "hold",
  "build",
  "bow",
  "cheer",
  "magnify",
  "think",
]

let preloaded = false

/** Warm the browser cache so pose swaps never flash an empty frame. */
export function preloadKitiPoses() {
  if (preloaded || typeof window === "undefined") return
  preloaded = true
  for (const file of KITI_WARM_POSES) {
    const image = new Image()
    image.decoding = "async"
    image.src = kitiPoseSrc(file)
  }
  for (const pose of KITI_BLINK_POSES) {
    const image = new Image()
    image.src = kitiBlinkSrc(pose)
  }
}
