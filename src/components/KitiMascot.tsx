import { useEffect, useRef, useState } from "react"

import {
  KITI_BLINK_POSES,
  KITI_POSE_MOTION,
  KitiPose,
  kitiBlinkSrc,
  kitiPoseSrc,
} from "../features/kiti/kitiPoses"

export const KITI_FACE_IMAGE = "/images/kiti/kiti-face.webp"

const FADE_MS = 160
const LEAN_MAX_DEG = 4
const LEAN_RANGE_PX = 480

interface KitiMascotProps {
  pose?: KitiPose
  className?: string
  /** Accessible name. Omit when the mascot is purely decorative. */
  label?: string
  /** Lean gently towards the mouse pointer when it comes near. */
  followPointer?: boolean
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  )
}

/*
 * Each KiTi pose is a looping animated drawing: arms, props and antennae are
 * bent smoothly from the shoulder, so limbs never come apart. A new pose is
 * shown only once its image has loaded and cross-fades over the previous one.
 * Idle poses blink every few seconds through a closed-eye overlay. Motion
 * pauses while KiTi is off screen or the tab is hidden.
 */
export function KitiMascot({ pose = "default", className, label, followPointer }: KitiMascotProps) {
  const [shown, setShown] = useState<KitiPose>(pose)
  const [leaving, setLeaving] = useState<KitiPose | null>(null)
  const [paused, setPaused] = useState(false)
  const rootRef = useRef<HTMLSpanElement>(null)
  const shownRef = useRef(shown)
  shownRef.current = shown

  // Swap pose once the new image is ready, keeping the old one to fade out.
  useEffect(() => {
    if (pose === shown) return
    let cancelled = false
    const image = new Image()
    image.decoding = "async"
    image.onload = image.onerror = () => {
      if (cancelled) return
      setLeaving(shownRef.current)
      setShown(pose)
    }
    image.src = kitiPoseSrc(pose)
    return () => {
      cancelled = true
    }
  }, [pose, shown])

  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(() => setLeaving(null), FADE_MS)
    return () => window.clearTimeout(timer)
  }, [leaving])

  // Pause CSS motion while off screen or in a hidden tab.
  useEffect(() => {
    const node = rootRef.current
    if (!node) return
    let visible = true
    const update = () => setPaused(!visible || document.hidden)
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => {
            visible = entries.some((entry) => entry.isIntersecting)
            update()
          })
    observer?.observe(node)
    document.addEventListener("visibilitychange", update)
    return () => {
      observer?.disconnect()
      document.removeEventListener("visibilitychange", update)
    }
  }, [])

  // Lean towards a nearby mouse pointer (desktop only).
  useEffect(() => {
    const node = rootRef.current
    if (!followPointer || !node || prefersReducedMotion()) return
    if (!window.matchMedia?.("(pointer: fine)").matches) return
    let frame = 0
    let lastX = 0
    let lastY = 0
    const apply = () => {
      frame = 0
      const rect = node.getBoundingClientRect()
      const dx = lastX - (rect.left + rect.width / 2)
      const dy = lastY - (rect.top + rect.height / 2)
      const near = Math.hypot(dx, dy) < LEAN_RANGE_PX
      const lean = near ? Math.max(-1, Math.min(1, dx / 160)) * LEAN_MAX_DEG : 0
      node.style.setProperty("--kiti-lean", `${lean.toFixed(2)}deg`)
    }
    const onMove = (event: PointerEvent) => {
      lastX = event.clientX
      lastY = event.clientY
      if (!frame) frame = window.requestAnimationFrame(apply)
    }
    window.addEventListener("pointermove", onMove, { passive: true })
    return () => {
      window.removeEventListener("pointermove", onMove)
      if (frame) window.cancelAnimationFrame(frame)
      node.style.removeProperty("--kiti-lean")
    }
  }, [followPointer])

  const classes = [
    "kiti",
    `kiti-motion-${KITI_POSE_MOTION[shown]}`,
    paused ? "is-paused" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ")

  return (
    <span
      ref={rootRef}
      className={classes}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <span className="kiti-stage">
        {leaving && (
          <span className="kiti-leaving" key={`leaving-${leaving}`}>
            <img className="kiti-sprite" src={kitiPoseSrc(leaving)} alt="" draggable={false} />
          </span>
        )}
        <span className="kiti-pop" key={shown}>
          <img
            className="kiti-sprite"
            src={kitiPoseSrc(shown)}
            alt=""
            draggable={false}
            decoding="async"
          />
          {KITI_BLINK_POSES.has(shown) && (
            <img
              className="kiti-blink"
              src={kitiBlinkSrc(shown)}
              alt=""
              draggable={false}
              decoding="async"
            />
          )}
        </span>
      </span>
    </span>
  )
}
