import { useCallback, useEffect, useRef, useState } from "react"
import ReactMarkdown from "react-markdown"

import { Icon } from "./Shared"
import { useLocation } from "react-router-dom"

import { KITI_FACE_IMAGE, KitiMascot } from "./KitiMascot"
import { useKitiDirector } from "./useKitiDirector"
import { KitiPose, emitKiti } from "../features/kiti/kitiPoses"
import {
  ChatMessage,
  buildScopedChatPrompt,
  createChatMessage,
  loadChatHistory,
  saveChatHistory,
  splitSpeechChunks,
  stripMarkdownForSpeech,
} from "../features/chat/chatSession"
import { supabase } from "../integrations/supabase/client"
import { useSiteContent } from "../context/SiteContentContext"

const STARTER_QUESTIONS = [
  "Tháp Rùa có những phiên bản nào?",
  "Hướng dẫn tôi bắt đầu lắp ghép mô hình.",
  "NFC trên sản phẩm dùng như thế nào?",
  "Tôi có thể trải nghiệm AR ra sao?",
  "Kể tôi nghe câu chuyện Phố Hàng Trống.",
]

interface SpeechRecognitionResultLike {
  isFinal: boolean
  0: { transcript: string }
}
interface SpeechRecognitionEventLike {
  resultIndex: number
  results: ArrayLike<SpeechRecognitionResultLike>
}
interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  onstart: (() => void) | null
  onend: (() => void) | null
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: { error: string }) => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null
  const voiceWindow = window as typeof window & {
    SpeechRecognition?: SpeechRecognitionConstructor
    webkitSpeechRecognition?: SpeechRecognitionConstructor
  }
  return (
    voiceWindow.SpeechRecognition ?? voiceWindow.webkitSpeechRecognition ?? null
  )
}

export default function Chatbox() {
  const { text } = useSiteContent()
  const [isOpen, setIsOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    typeof window === "undefined" ? [] : loadChatHistory(window.localStorage),
  )
  const [inputValue, setInputValue] = useState("")
  const [isTyping, setIsTyping] = useState(false)
  const [isListening, setIsListening] = useState(false)
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [isPointing, setIsPointing] = useState(false)
  const [isPresenting, setIsPresenting] = useState(false)
  const [isGreeting, setIsGreeting] = useState(false)
  const [isBowing, setIsBowing] = useState(false)
  const { pathname } = useLocation()
  const wasTypingRef = useRef(false)
  const [voiceNotice, setVoiceNotice] = useState("")
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioUrlRef = useRef("")
  const conversationGenerationRef = useRef(0)
  const speechGenerationRef = useRef(0)
  const supportsVoiceInput = Boolean(getSpeechRecognitionConstructor())
  const supportsVoiceOutput = typeof window !== "undefined" && "Audio" in window

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages, isTyping])

  useEffect(() => {
    if (typeof window !== "undefined")
      saveChatHistory(window.localStorage, messages)
  }, [messages])

  useEffect(() => {
    return () => {
      speechGenerationRef.current += 1
      recognitionRef.current?.abort()
      audioRef.current?.pause()
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
    }
  }, [])

  const stopSpeaking = useCallback(() => {
    if (!supportsVoiceOutput) return
    speechGenerationRef.current += 1
    audioRef.current?.pause()
    audioRef.current = null
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current)
      audioUrlRef.current = ""
    }
    setIsSpeaking(false)
  }, [supportsVoiceOutput])

  const fetchSpeechBlob = useCallback(async (text: string) => {
    try {
      const { data, error } = await supabase.functions.invoke(
        "heritage-speech",
        { body: { text } },
      )
      return !error && data instanceof Blob ? data : null
    } catch {
      return null
    }
  }, [])

  const playSpeechBlob = useCallback(
    (blob: Blob, generation: number) =>
      new Promise<"ended" | "stopped" | "error" | "blocked">((resolve) => {
        const audioUrl = URL.createObjectURL(blob)
        const audio = new Audio(audioUrl)
        audioRef.current = audio
        audioUrlRef.current = audioUrl
        const finish = (
          result: "ended" | "stopped" | "error" | "blocked",
        ) => {
          URL.revokeObjectURL(audioUrl)
          if (audioUrlRef.current === audioUrl) audioUrlRef.current = ""
          resolve(result)
        }
        audio.onplay = () => {
          if (generation === speechGenerationRef.current) {
            setVoiceNotice("")
            setIsSpeaking(true)
          }
        }
        audio.onended = () => finish("ended")
        audio.onpause = () => {
          if (!audio.ended) finish("stopped")
        }
        audio.onerror = () => finish("error")
        audio.play().catch(() => finish("blocked"))
      }),
    [],
  )

  const speakReply = useCallback(
    async (reply: string, isSpeechScript = false) => {
      if (!supportsVoiceOutput) {
        setVoiceNotice(
          "Trình duyệt này chưa hỗ trợ đọc câu trả lời bằng giọng nói.",
        )
        return
      }
      stopSpeaking()
      const activeGeneration = ++speechGenerationRef.current
      setVoiceNotice("Đang chuẩn bị giọng đọc AI…")

      // Bản lời nói giữ dấu * để giọng đọc biết chỗ cần nhấn mạnh.
      const spokenText = isSpeechScript
        ? reply.replace(/\s*\n+\s*/g, " ").trim()
        : stripMarkdownForSpeech(reply)
      const chunks = splitSpeechChunks(spokenText)
      // Tạo âm thanh của mọi đoạn song song, đoạn đầu về là phát ngay.
      const requests = chunks.map((chunk) => fetchSpeechBlob(chunk))

      for (let index = 0; index < requests.length; index += 1) {
        const blob = await requests[index]
        if (activeGeneration !== speechGenerationRef.current) return
        if (!blob) {
          setIsSpeaking(false)
          setVoiceNotice(
            "Chưa phát được giọng đọc. Anh/chị có thể bấm biểu tượng loa để thử lại.",
          )
          return
        }
        const result = await playSpeechBlob(blob, activeGeneration)
        if (activeGeneration !== speechGenerationRef.current) return
        if (result === "blocked") {
          setIsSpeaking(false)
          setVoiceNotice(
            "Trình duyệt đang chặn tự phát âm thanh. Anh/chị hãy bấm biểu tượng loa dưới câu trả lời.",
          )
          return
        }
        if (result !== "ended") {
          setIsSpeaking(false)
          setVoiceNotice(
            "Chưa phát được giọng đọc. Anh/chị vui lòng bấm biểu tượng loa để thử lại.",
          )
          return
        }
      }
      setIsSpeaking(false)
      setVoiceNotice("")
    },
    [fetchSpeechBlob, playSpeechBlob, stopSpeaking, supportsVoiceOutput],
  )

  const handleSend = useCallback(
    async (text: string) => {
      const cleanedText = text.trim()
      if (!cleanedText || isTyping) return
      const conversationGeneration = conversationGenerationRef.current
      const userMessage = createChatMessage("user", cleanedText)
      setMessages((previous) => [...previous, userMessage].slice(-30))
      setInputValue("")
      setVoiceNotice("")
      setIsTyping(true)
      recognitionRef.current?.stop()

      try {
        const scopedPrompt = buildScopedChatPrompt(messages, userMessage.text)
        const { data, error } = await supabase.functions.invoke(
          "heritage-chat",
          {
            body: {
              messages: [{ sender: "user", text: scopedPrompt }],
            },
          },
        )
        let reply = data?.reply as string | undefined
        const speech =
          reply && typeof data?.speech === "string" ? data.speech : undefined
        if (!reply) {
          let message = data?.error as string | undefined
          if (!message && error && "context" in error) {
            try {
              message = (await (error as { context: Response }).context.json())
                .error
            } catch {
              // Use the friendly fallback below when the response is not JSON.
            }
          }
          reply = message || "Trợ lý tạm thời không phản hồi. Vui lòng thử lại."
        }
        reply = reply.replace(/[\u2013\u2014]/g, "-")
        const assistantMessage = createChatMessage(
          "assistant",
          reply,
          Date.now() + 1,
          speech,
        )
        if (conversationGenerationRef.current !== conversationGeneration) return
        setMessages((previous) => [...previous, assistantMessage].slice(-30))
        if (assistantMessage.speech) void speakReply(assistantMessage.speech, true)
        else void speakReply(reply)
      } catch {
        if (conversationGenerationRef.current !== conversationGeneration) return
        const fallback = "Không kết nối được trợ lý. Vui lòng thử lại."
        emitKiti("chat-error")
        setMessages((previous) => [
          ...previous,
          createChatMessage("assistant", fallback, Date.now() + 1),
        ])
        void speakReply(fallback)
      } finally {
        if (conversationGenerationRef.current === conversationGeneration) {
          setIsTyping(false)
        }
      }
    },
    [isTyping, messages, speakReply],
  )

  const toggleListening = () => {
    if (isListening) {
      recognitionRef.current?.stop()
      return
    }
    const Recognition = getSpeechRecognitionConstructor()
    if (!Recognition) {
      setVoiceNotice("Trình duyệt này chưa hỗ trợ nhập câu hỏi bằng giọng nói.")
      return
    }
    stopSpeaking()
    const recognition = new Recognition()
    recognition.lang = "vi-VN"
    recognition.continuous = false
    recognition.interimResults = true
    recognition.onstart = () => {
      setIsListening(true)
      setVoiceNotice("Đang nghe… Hãy nói câu hỏi của bạn.")
    }
    recognition.onend = () => setIsListening(false)
    recognition.onerror = ({ error }) => {
      setIsListening(false)
      if (error !== "aborted") {
        setVoiceNotice(
          error === "not-allowed"
            ? "Bạn cần cho phép dùng microphone để hỏi bằng giọng nói."
            : "Chưa nghe rõ. Bạn vui lòng thử lại.",
        )
      }
    }
    recognition.onresult = (event) => {
      let interimText = ""
      let finalText = ""
      for (
        let index = event.resultIndex;
        index < event.results.length;
        index += 1
      ) {
        const result = event.results[index]
        if (result.isFinal) finalText += result[0].transcript
        else interimText += result[0].transcript
      }
      setInputValue(finalText || interimText)
      if (finalText.trim()) void handleSend(finalText)
    }
    recognitionRef.current = recognition
    try {
      recognition.start()
    } catch {
      setIsListening(false)
      setVoiceNotice(
        "Không mở được microphone. Anh/chị có thể nhập câu hỏi bằng chữ.",
      )
    }
  }

  const clearConversation = () => {
    conversationGenerationRef.current += 1
    recognitionRef.current?.abort()
    stopSpeaking()
    setMessages([])
    setInputValue("")
    setIsListening(false)
    setIsTyping(false)
    setVoiceNotice("Đã xóa lịch sử trò chuyện trên thiết bị này.")
  }

  const closeChat = () => {
    conversationGenerationRef.current += 1
    recognitionRef.current?.abort()
    stopSpeaking()
    setIsListening(false)
    setIsTyping(false)
    setIsOpen(false)
    setIsBowing(true)
  }

  const openChat = () => {
    setIsPointing(false)
    setIsGreeting(true)
    setIsOpen(true)
  }

  useEffect(() => {
    if (!isGreeting) return
    const timer = window.setTimeout(() => setIsGreeting(false), 1400)
    return () => window.clearTimeout(timer)
  }, [isGreeting])

  useEffect(() => {
    if (!isBowing) return
    const timer = window.setTimeout(() => setIsBowing(false), 1300)
    return () => window.clearTimeout(timer)
  }, [isBowing])

  const { reaction, ambient } = useKitiDirector({ isOpen, pathname })
  const mascotTapsRef = useRef<number[]>([])
  const [isTucked, setIsTucked] = useState(false)
  // On phones KiTi slides half out of the way while the page is scrolling.
  useEffect(() => {
    let timer = 0
    const onScroll = () => {
      if (window.innerWidth > 580) return
      setIsTucked(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setIsTucked(false), 900)
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      window.removeEventListener("scroll", onScroll)
      window.clearTimeout(timer)
    }
  }, [])
  // Three quick taps on KiTi in the chat header make it jump.
  const handleMascotTap = () => {
    const now = Date.now()
    const recent = [...mascotTapsRef.current.filter((time) => now - time < 900), now]
    mascotTapsRef.current = recent.length >= 3 ? [] : recent
    if (recent.length >= 3) emitKiti("kiti-tap")
  }

  useEffect(() => {
    if (wasTypingRef.current && !isTyping) {
      setIsPresenting(true)
      const timer = window.setTimeout(() => setIsPresenting(false), 1600)
      wasTypingRef.current = isTyping
      return () => window.clearTimeout(timer)
    }
    wasTypingRef.current = isTyping
  }, [isTyping])

  const headerPose: KitiPose =
    reaction ??
    (isGreeting
      ? "wave"
      : isListening
        ? "ponder"
        : isTyping
          ? "build"
          : isPresenting
            ? "guide"
            : isSpeaking
              ? "reading"
              : "hold")

  const triggerPose: KitiPose =
    reaction ?? (isBowing ? "bow" : isPointing ? "guide" : (ambient ?? "default"))

  return (
    <>
      <button
        type="button"
        onClick={openChat}
        onPointerEnter={() => setIsPointing(true)}
        onPointerLeave={() => setIsPointing(false)}
        onFocus={() => setIsPointing(true)}
        onBlur={() => setIsPointing(false)}
        className={`chat-floating-trigger${isTucked ? " is-tucked" : ""}`}
        style={{ display: isOpen ? "none" : "flex" }}
        aria-label="Mở trò chuyện với KiTi"
        aria-expanded={isOpen}
        aria-controls="kiti-chat-panel"
      >
        <KitiMascot
          className="chat-trigger-mascot"
          pose={triggerPose}
          followPointer
        />
        <span className="chat-trigger-greeting" aria-hidden="true">
          Mình cùng khám phá nhé!
        </span>
      </button>

      {isOpen && (
        <section
          id="kiti-chat-panel"
          className="chat-panel-container"
          aria-label="Trợ lý Kiến Tích Việt"
        >
          <header className="chat-panel-header">
            <div className="chat-panel-title">
              <span className="chat-mascot-header" onClick={handleMascotTap}>
                <KitiMascot pose={headerPose} label="KiTi, linh vật Kiến Tích Việt" />
                {isSpeaking && (
                  <span className="chat-speaking-wave" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                )}
              </span>
              <div>
                <h3>{text("chat.title")}</h3>
                <small>
                  {isTyping
                    ? "KiTi đang tìm câu trả lời…"
                    : isListening
                      ? "KiTi đang lắng nghe…"
                      : isSpeaking
                        ? "KiTi đang đọc cho bạn nghe…"
                        : text("chat.subtitle")}
                </small>
              </div>
            </div>
            <div className="chat-header-actions">
              {messages.length > 0 && (
                <button
                  onClick={clearConversation}
                  aria-label="Xóa lịch sử trò chuyện"
                >
                  <Icon name="trash" size={19} />
                </button>
              )}
              <button onClick={closeChat} aria-label="Đóng chat">
                <Icon name="close" size={22} />
              </button>
            </div>
          </header>

          <div className="chat-messages" aria-live="polite">
            {messages.length === 0 ? (
              <div className="chat-welcome">
                <KitiMascot
                  className="chat-mascot-welcome"
                  pose={isListening ? "ponder" : "wave"}
                />
                <h4>{text("chat.welcomeTitle")}</h4>
                <p>{text("chat.welcomeBody")}</p>
                <div className="chat-starter-list">
                  {STARTER_QUESTIONS.map((question) => (
                    <button
                      key={question}
                      onClick={() => void handleSend(question)}
                    >
                      {question}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((message) => (
                <div
                  key={message.id}
                  className={`chat-message-row chat-message-${message.sender}`}
                >
                  {message.sender === "assistant" && (
                    <span className="chat-mascot-frame chat-message-avatar">
                      <img src={KITI_FACE_IMAGE} alt="" />
                    </span>
                  )}
                  <div
                    className={
                      message.sender === "assistant"
                        ? "chat-assistant-content"
                        : "chat-user-content"
                    }
                  >
                    <div
                      className={`chat-message-bubble ${
                        message.sender === "assistant" ? "markdown-body" : ""
                      }`}
                    >
                      {message.sender === "assistant" ? (
                        <ReactMarkdown>{message.text}</ReactMarkdown>
                      ) : (
                        message.text
                      )}
                    </div>
                    {message.sender === "assistant" && (
                      <button
                        className="chat-replay-button"
                        type="button"
                        onClick={() =>
                          message.speech
                            ? void speakReply(message.speech, true)
                            : void speakReply(message.text)
                        }
                        aria-label="Đọc câu trả lời bằng giọng AI"
                        title="Nghe câu trả lời"
                      >
                        <Icon name="headphones" size={15} />
                        Nghe lại
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
            {isTyping && (
              <div className="chat-message-row chat-message-assistant">
                <span className="chat-mascot-frame chat-message-avatar is-thinking">
                  <img src={KITI_FACE_IMAGE} alt="" />
                </span>
                <div className="chat-typing" aria-label="Trợ lý đang trả lời">
                  <span className="chat-assembly-blocks" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span>KiTi đang ghép câu trả lời…</span>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {(voiceNotice || isSpeaking) && (
            <div className="chat-voice-status" role="status">
              <span>
                {isSpeaking ? "Linh vật đang đọc câu trả lời…" : voiceNotice}
              </span>
              {isSpeaking && <button onClick={stopSpeaking}>Dừng đọc</button>}
            </div>
          )}

          <div className="chat-input-wrap">
            <button
              className={`chat-voice-button ${
                isListening ? "is-listening" : ""
              }`}
              type="button"
              onClick={toggleListening}
              disabled={isTyping}
              aria-label={isListening ? "Dừng nghe" : "Hỏi bằng giọng nói"}
              title={
                supportsVoiceInput
                  ? "Hỏi bằng giọng nói"
                  : "Voice chưa được hỗ trợ"
              }
            >
              <Icon name={isListening ? "close" : "microphone"} size={21} />
            </button>
            <textarea
              value={inputValue}
              onChange={(event) => setInputValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault()
                  void handleSend(inputValue)
                }
              }}
              placeholder={
                isListening ? "Đang nghe…" : text("chat.placeholder")
              }
              maxLength={2000}
              rows={1}
            />
            <button
              className="chat-send-button"
              onClick={() => void handleSend(inputValue)}
              disabled={!inputValue.trim() || isTyping}
              aria-label="Gửi tin nhắn"
            >
              <Icon name="arrow" size={23} />
            </button>
          </div>
          <small className="chat-voice-privacy">
            Khi bật micro, trình duyệt có thể gửi âm thanh tới nhà cung cấp dịch
            vụ nhận dạng giọng nói trực tuyến. Giọng đọc câu trả lời được tạo
            bởi AI.
          </small>
        </section>
      )}
    </>
  )
}
