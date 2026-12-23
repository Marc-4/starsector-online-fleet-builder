import { describe, expect, it, vi } from "vitest"
import { buildShareUrl, fleetHashFromLocation } from "./shareFleet"

describe("fleetHashFromLocation", () => {
  it("extracts the fleet payload", () => {
    expect(fleetHashFromLocation("#fleet=abc123")).toBe("abc123")
    expect(fleetHashFromLocation("fleet=abc123")).toBe("abc123")
  })

  it("returns null without a fleet", () => {
    expect(fleetHashFromLocation("#other=1")).toBeNull()
    expect(fleetHashFromLocation("#fleet=")).toBeNull()
    expect(fleetHashFromLocation("")).toBeNull()
  })
})

describe("buildShareUrl", () => {
  it("uses the long url when no shortener is configured", async () => {
    const out = await buildShareUrl("abc", "https://app/#fleet=abc", {
      shortenerUrl: ""
    })
    expect(out).toEqual({ url: "https://app/#fleet=abc", shortened: false })
  })

  it("posts to the shortener and returns its url", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ url: "https://s/f/xyz" }), {
          status: 200
        })
    )
    const out = await buildShareUrl("abc", "https://app/#fleet=abc", {
      shortenerUrl: "https://s/",
      fetchImpl: fetchImpl as typeof fetch
    })
    expect(out).toEqual({ url: "https://s/f/xyz", shortened: true })
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://s/api/fleets",
      expect.objectContaining({ method: "POST" })
    )
  })

  it("falls back to the long url when the shortener fails", async () => {
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 500 }))
    const out = await buildShareUrl("abc", "https://app/#fleet=abc", {
      shortenerUrl: "https://s",
      fetchImpl: fetchImpl as typeof fetch
    })
    expect(out).toEqual({ url: "https://app/#fleet=abc", shortened: false })
  })

  it("falls back when the shortener is unreachable", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline")
    })
    const out = await buildShareUrl("abc", "https://app/#fleet=abc", {
      shortenerUrl: "https://s",
      fetchImpl: fetchImpl as typeof fetch
    })
    expect(out).toEqual({ url: "https://app/#fleet=abc", shortened: false })
  })
})
