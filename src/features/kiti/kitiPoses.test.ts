import { describe, expect, it, vi } from "vitest"

import {
  KITI_EVENT_NAME,
  KITI_POSES,
  KITI_POSE_MOTION,
  KITI_REACTIONS,
  KITI_WARM_POSES,
  emitKiti,
  kitiPoseSrc,
} from "./kitiPoses"

describe("KiTi poses", () => {
  it("gives every pose a motion", () => {
    for (const pose of KITI_POSES) expect(KITI_POSE_MOTION[pose]).toBeTruthy()
  })

  it("maps every reaction to a known pose with a positive duration", () => {
    for (const reaction of Object.values(KITI_REACTIONS)) {
      expect(KITI_POSES).toContain(reaction.pose)
      expect(reaction.duration).toBeGreaterThan(0)
      if (reaction.then) expect(KITI_POSES).toContain(reaction.then.pose)
    }
  })

  it("only warms poses that exist", () => {
    for (const pose of KITI_WARM_POSES) expect(KITI_POSES).toContain(pose)
  })

  it("builds the sprite path from the pose name", () => {
    expect(kitiPoseSrc("wave")).toBe("/images/kiti/poses/wave.webp")
  })

  it("broadcasts events on window", () => {
    vi.useFakeTimers()
    const target = new EventTarget()
    vi.stubGlobal(
      "window",
      Object.assign(target, {
        setTimeout: (fn: () => void, ms?: number) => globalThis.setTimeout(fn, ms),
      }),
    )
    const listener = vi.fn()
    window.addEventListener(KITI_EVENT_NAME, listener)
    emitKiti("add-to-cart")
    expect(listener).not.toHaveBeenCalled()
    vi.runAllTimers()
    window.removeEventListener(KITI_EVENT_NAME, listener)
    expect(listener).toHaveBeenCalledTimes(1)
    expect((listener.mock.calls[0][0] as CustomEvent).detail).toBe("add-to-cart")
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it("does nothing without a window", () => {
    expect(() => emitKiti("welcome")).not.toThrow()
  })
})
