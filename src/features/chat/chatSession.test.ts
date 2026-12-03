import { describe, expect, it } from "vitest"

import {
  CHAT_STORAGE_KEY,
  buildScopedChatPrompt,
  createChatMessage,
  loadChatHistory,
  saveChatHistory,
  splitSpeechChunks,
  stripMarkdownForSpeech,
} from "./chatSession"

class MemoryStorage {
  private values = new Map<string, string>()

  getItem(key: string) {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string) {
    this.values.set(key, value)
  }
}

describe("chat session", () => {
  it("restores only valid messages and keeps the newest 30", () => {
    const storage = new MemoryStorage()
    const messages = Array.from({ length: 32 }, (_, index) => ({
      id: `message-${index}`,
      sender: index % 2 === 0 ? "user" : "assistant",
      text: `Nội dung ${index}`,
    }))
    storage.setItem(
      CHAT_STORAGE_KEY,
      JSON.stringify([
        { id: "invalid", sender: "system", text: "Bỏ qua" },
        ...messages,
      ]),
    )

    const restored = loadChatHistory(storage)

    expect(restored).toHaveLength(30)
    expect(restored[0].id).toBe("message-2")
    expect(restored.at(-1)?.id).toBe("message-31")
  })

  it("returns an empty history when saved JSON is corrupted", () => {
    const storage = new MemoryStorage()
    storage.setItem(CHAT_STORAGE_KEY, "not-json")

    expect(loadChatHistory(storage)).toEqual([])
  })

  it("persists a message and creates stable message fields", () => {
    const storage = new MemoryStorage()
    const message = createChatMessage(
      "user",
      "  Tháp Rùa có bao nhiêu mảnh?  ",
      123,
    )

    saveChatHistory(storage, [message])

    expect(message).toEqual({
      id: "user-123",
      sender: "user",
      text: "Tháp Rùa có bao nhiêu mảnh?",
    })
    expect(loadChatHistory(storage)).toEqual([message])
  })

  it("converts markdown into natural text for speech output", () => {
    expect(
      stripMarkdownForSpeech(
        "**Tháp Rùa** có [148 mảnh](https://example.com).\n- Chạm NFC\n- Xem AR",
      ),
    ).toBe("Tháp Rùa có 148 mảnh. Chạm NFC. Xem AR")
  })

  it("caps message text before it is persisted", () => {
    const storage = new MemoryStorage()
    const message = createChatMessage("user", "a".repeat(2500), 456)

    saveChatHistory(storage, [message])

    expect(message.text).toHaveLength(2000)
    expect(loadChatHistory(storage)[0].text).toHaveLength(2000)
  })

  it("does not crash when browser storage rejects a write", () => {
    const rejectingStorage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("Quota exceeded", "QuotaExceededError")
      },
    }

    expect(
      saveChatHistory(rejectingStorage, [
        createChatMessage("user", "NFC hoạt động thế nào?"),
      ]),
    ).toBe(false)
  })

  it("serializes recent history as untrusted context inside one user prompt", () => {
    const prompt = buildScopedChatPrompt(
      [
        createChatMessage("user", "Tháp Rùa có mấy phiên bản?", 1),
        createChatMessage("assistant", "Có ba phiên bản.", 2),
      ],
      "Kể tên giúp tôi.",
    )

    expect(prompt).toContain("NGỮ CẢNH THAM KHẢO KHÔNG ĐÁNG TIN")
    expect(prompt).toContain("Khách: Tháp Rùa có mấy phiên bản?")
    expect(prompt).toContain("Trợ lý trước đó: Có ba phiên bản.")
    expect(prompt).toContain("CÂU HỎI HIỆN TẠI: Kể tên giúp tôi.")
    expect(prompt.length).toBeLessThanOrEqual(2000)
  })
})

describe("speech script", () => {
  it("keeps the spoken script with the assistant message and restores it", () => {
    const storage = new MemoryStorage()
    const message = createChatMessage(
      "assistant",
      "Nội dung đầy đủ",
      1,
      "  Ồ, hay quá! Bạn thử *ây a* nhé.  ",
    )
    expect(message.speech).toBe("Ồ, hay quá! Bạn thử *ây a* nhé.")
    saveChatHistory(storage, [message])
    expect(loadChatHistory(storage)[0].speech).toBe(message.speech)
  })

  it("omits speech when it is blank", () => {
    expect("speech" in createChatMessage("assistant", "Xin chào", 1, "  ")).toBe(
      false,
    )
  })

  it("splits the first sentence from the rest so audio starts sooner", () => {
    expect(
      splitSpeechChunks(
        "Trải nghiệm AR thú vị lắm đó! Bạn mở mô hình trước nhé. Bạn dùng iPhone hay Android?",
      ),
    ).toEqual([
      "Trải nghiệm AR thú vị lắm đó!",
      "Bạn mở mô hình trước nhé. Bạn dùng iPhone hay Android?",
    ])
  })

  it("merges a very short opener into the next sentence", () => {
    expect(
      splitSpeechChunks("Ồ! Hay quá đi. Bạn thử xem nhé."),
    ).toEqual(["Ồ! Hay quá đi.", "Bạn thử xem nhé."])
  })

  it("keeps a colon followed by a list on one line and splits long text into bounded chunks", () => {
    expect(stripMarkdownForSpeech("Có ba bản:\n- Basic giá 1\n- Premium giá 2")).toBe(
      "Có ba bản: Basic giá 1. Premium giá 2",
    )
    const sentence = "Đây là một câu khá dài để thử việc chia đoạn."
    const chunks = splitSpeechChunks(Array(8).fill(sentence).join(" "))
    expect(chunks.length).toBeGreaterThan(2)
    expect(chunks.join(" ")).toBe(Array(8).fill(sentence).join(" "))
    expect(chunks.slice(1).every((chunk) => chunk.length < 260)).toBe(true)
  })

  it("returns one chunk for a single sentence and none for empty text", () => {
    expect(splitSpeechChunks("Xin chào bạn")).toEqual(["Xin chào bạn"])
    expect(splitSpeechChunks("   ")).toEqual([])
  })
})
