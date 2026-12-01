import { useEffect, useRef, useState } from "react"

import {
  KITI_EVENT_NAME,
  KITI_REACTIONS,
  KitiEvent,
  KitiPose,
  emitKiti,
  preloadKitiPoses,
} from "../features/kiti/kitiPoses"

const GLANCE_POSES: KitiPose[] = ["magnify", "think", "giggle", "hips"]
const LONG_IDLE_MS = 30_000
const HOVER_COOLDOWN_MS = 6_000
const GLANCE_MS = 3_100
const PAGE_END_GAP = 120

/** True while the visitor is typing somewhere, so KiTi stays quiet. */
function isVisitorTyping() {
  const active = document.activeElement as HTMLElement | null
  if (!active) return false
  const tag = active.tagName
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || active.isContentEditable
}

interface DirectorOptions {
  isOpen: boolean
  pathname: string
}

/**
 * Decides what KiTi reacts to: events broadcast by the website (emitKiti),
 * a one-time greeting, a scroll hint on the home page, a nudge at the end of
 * a page, small idle glances and a "reading" pose when the visitor has been
 * away for a while. It stays quiet while the visitor types or the tab is hidden.
 */
export function useKitiDirector({ isOpen, pathname }: DirectorOptions) {
  const [reaction, setReaction] = useState<KitiPose | null>(null)
  const [ambient, setAmbient] = useState<KitiPose | null>(null)
  const timersRef = useRef<number[]>([])
  const reactingRef = useRef(false)

  // Event reactions, with an optional follow-up pose.
  useEffect(() => {
    const clear = () => {
      timersRef.current.forEach((timer) => window.clearTimeout(timer))
      timersRef.current = []
    }
    const handle = (event: Event) => {
      const name = (event as CustomEvent<KitiEvent>).detail
      const reactionConfig = KITI_REACTIONS[name]
      if (!reactionConfig) return
      clear()
      reactingRef.current = true
      setReaction(reactionConfig.pose)
      const first = window.setTimeout(() => {
        if (reactionConfig.then) {
          setReaction(reactionConfig.then.pose)
          timersRef.current.push(
            window.setTimeout(() => {
              reactingRef.current = false
              setReaction(null)
            }, reactionConfig.then.duration),
          )
        } else {
          reactingRef.current = false
          setReaction(null)
        }
      }, reactionConfig.duration)
      timersRef.current.push(first)
    }
    window.addEventListener(KITI_EVENT_NAME, handle)
    return () => {
      window.removeEventListener(KITI_EVENT_NAME, handle)
      clear()
    }
  }, [])

  // Greeting once per visit, then warm the pose cache.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      preloadKitiPoses()
      try {
        if (window.sessionStorage.getItem("ktv_kiti_welcomed")) return
        window.sessionStorage.setItem("ktv_kiti_welcomed", "1")
      } catch {
        // Storage can be unavailable (private mode); greeting still plays.
      }
      emitKiti("welcome")
    }, 1200)
    return () => window.clearTimeout(timer)
  }, [])

  // Hovering a product card makes KiTi take a closer look.
  useEffect(() => {
    let lastHover = 0
    const onOver = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (!target?.closest?.(".product-card")) return
      const now = Date.now()
      if (now - lastHover < HOVER_COOLDOWN_MS || reactingRef.current || isVisitorTyping()) return
      lastHover = now
      emitKiti("product-hover")
    }
    document.addEventListener("pointerover", onOver)
    return () => document.removeEventListener("pointerover", onOver)
  }, [])

  // Scroll hint on the home page when the visitor has not scrolled yet.
  useEffect(() => {
    if (pathname !== "/") return
    const timer = window.setTimeout(() => {
      if (window.scrollY < 40 && !document.hidden && !isVisitorTyping()) emitKiti("scroll-hint")
    }, 8000)
    return () => window.clearTimeout(timer)
  }, [pathname])

  // Reaching the end of a long page: KiTi points back up, once per page.
  useEffect(() => {
    let done = false
    let frame = 0
    const check = () => {
      frame = 0
      const root = document.documentElement
      if (root.scrollHeight <= window.innerHeight * 1.5) return
      if (window.scrollY + window.innerHeight < root.scrollHeight - PAGE_END_GAP) return
      if (done || reactingRef.current || isVisitorTyping()) return
      done = true
      emitKiti("scroll-end")
    }
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(check)
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      window.removeEventListener("scroll", onScroll)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [pathname])

  // Small glances while idle, "reading" after a long time without activity.
  useEffect(() => {
    if (isOpen) {
      setAmbient(null)
      return
    }
    let glanceTimer = 0
    let resetTimer = 0
    let idleTimer = 0
    let isLongIdle = false

    const scheduleGlance = () => {
      glanceTimer = window.setTimeout(
        () => {
          if (!reactingRef.current && !isLongIdle && !document.hidden && !isVisitorTyping()) {
            const pose = GLANCE_POSES[Math.floor(Math.random() * GLANCE_POSES.length)]
            setAmbient(pose)
            resetTimer = window.setTimeout(() => setAmbient(null), GLANCE_MS)
          }
          scheduleGlance()
        },
        11_000 + Math.random() * 5_000,
      )
    }
    const armIdle = () => {
      window.clearTimeout(idleTimer)
      if (isLongIdle) {
        isLongIdle = false
        setAmbient(null)
      }
      idleTimer = window.setTimeout(() => {
        if (isVisitorTyping()) return
        isLongIdle = true
        setAmbient("reading")
      }, LONG_IDLE_MS)
    }
    const activity = ["pointermove", "keydown", "scroll", "touchstart"] as const
    activity.forEach((name) => window.addEventListener(name, armIdle, { passive: true }))
    armIdle()
    scheduleGlance()
    return () => {
      activity.forEach((name) => window.removeEventListener(name, armIdle))
      window.clearTimeout(glanceTimer)
      window.clearTimeout(resetTimer)
      window.clearTimeout(idleTimer)
    }
  }, [isOpen])

  return { reaction, ambient }
}
