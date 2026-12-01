import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import type { User } from "@supabase/supabase-js"

import { useCatalog } from "../context/CatalogContext"
import {
  MAX_PRODUCT_GALLERY_IMAGES,
  moveGalleryImageToFront,
  validateProductImage,
  type CatalogVariant,
} from "../features/catalog/catalog"
import { supabase } from "../integrations/supabase/client"
import { compressProductImage } from "../features/catalog/compressImage"
import { Icon } from "../components/Shared"
import AdminContentEditor from "../components/admin/AdminContentEditor"
import AdminReviews from "../components/admin/AdminReviews"
import type { ProductSpecifications } from "../data/products"

interface EditorItem {
  key: string
  title: string
  subtitle: string
  price: string
  imageUrl: string | null
  imageUrls: string[]
  previewImageUrl: string
  isVisible: boolean
  revision: number
  specifications: ProductSpecifications
  variant?: CatalogVariant
}

interface EditorGroup {
  id: string
  name: string
  items: EditorItem[]
}

const SPECIFICATION_FIELDS = [
  ["pieces", "Số mảnh"],
  ["time", "Thời gian"],
  ["difficulty", "Độ khó"],
  ["material", "Chất liệu"],
  ["size", "Kích thước"],
  ["audience", "Đối tượng"],
] as const

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved" }
  | { kind: "error"; message: string }

function sameList(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

function sameSpecifications(a: ProductSpecifications, b: ProductSpecifications) {
  return SPECIFICATION_FIELDS.every(([key]) => a[key] === b[key])
}

function CatalogEditorCard({
  item,
  onSaved,
}: {
  item: EditorItem
  onSaved: () => Promise<void>
}) {
  const [price, setPrice] = useState(item.price)
  const [isVisible, setIsVisible] = useState(item.isVisible)
  const [files, setFiles] = useState<File[]>([])
  const [galleryUrls, setGalleryUrls] = useState(item.imageUrls)
  const [pendingPreviewUrls, setPendingPreviewUrls] = useState<string[]>([])
  const [newFilesFirst, setNewFilesFirst] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>({ kind: "idle" })
  const [notice, setNotice] = useState("")
  const [preparing, setPreparing] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [specifications, setSpecifications] = useState(item.specifications)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const itemRef = useRef(item)
  itemRef.current = item

  // Reset only when this row was saved (new revision), so refreshing the
  // catalog after another card saves never wipes unsaved edits here.
  useEffect(() => {
    const current = itemRef.current
    setPrice(current.price)
    setIsVisible(current.isVisible)
    setGalleryUrls(current.imageUrls)
    setFiles([])
    setNewFilesFirst(false)
    setSpecifications(current.specifications)
  }, [item.key, item.revision])

  useEffect(() => {
    const objectUrls = files.map((file) => URL.createObjectURL(file))
    setPendingPreviewUrls(objectUrls)
    return () => objectUrls.forEach((url) => URL.revokeObjectURL(url))
  }, [files])

  useEffect(() => {
    if (saveState.kind !== "saved") return
    const timer = window.setTimeout(() => setSaveState({ kind: "idle" }), 2400)
    return () => window.clearTimeout(timer)
  }, [saveState])

  const totalImages = galleryUrls.length + files.length
  const isDirty =
    price.trim() !== item.price.trim() ||
    isVisible !== item.isVisible ||
    files.length > 0 ||
    newFilesFirst ||
    !sameList(galleryUrls, item.imageUrls) ||
    !sameSpecifications(specifications, item.specifications)
  const saving = saveState.kind === "saving"

  const addFiles = async (selectedFiles: File[]) => {
    const images = selectedFiles.filter((file) => file.type.startsWith("image/"))
    if (!images.length) {
      setNotice("Chỉ nhận tệp ảnh")
      return
    }
    const room = MAX_PRODUCT_GALLERY_IMAGES - totalImages
    if (room <= 0) {
      setNotice(`Tối đa ${MAX_PRODUCT_GALLERY_IMAGES} ảnh`)
      return
    }
    setNotice("")
    setPreparing(true)
    try {
      const prepared = await Promise.all(images.slice(0, room).map(compressProductImage))
      const invalid = prepared.map(validateProductImage).find(Boolean)
      if (invalid) {
        setNotice(invalid.replace(/\.$/, ""))
        return
      }
      setFiles((current) => [...current, ...prepared])
      if (images.length > room) setNotice(`Chỉ thêm ${room} ảnh, tối đa ${MAX_PRODUCT_GALLERY_IMAGES}`)
    } finally {
      setPreparing(false)
    }
  }

  const coverUrl = newFilesFirst
    ? pendingPreviewUrls[0] || galleryUrls[0] || item.previewImageUrl
    : galleryUrls[0] || pendingPreviewUrls[0] || item.previewImageUrl

  const handleSave = async () => {
    if (!isDirty || saving) return
    const normalizedPrice = price.trim()
    if (!normalizedPrice) {
      setSaveState({ kind: "error", message: "Nhập giá hiển thị" })
      return
    }
    const missing = SPECIFICATION_FIELDS.find(([key]) => !specifications[key].trim())
    if (missing) {
      setSaveState({ kind: "error", message: `Nhập ${missing[1].toLowerCase()}` })
      return
    }

    setSaveState({ kind: "saving" })
    try {
      const formData = new FormData()
      formData.append("productKey", item.key)
      formData.append("price", normalizedPrice)
      formData.append("isVisible", String(isVisible))
      formData.append("imageUrls", JSON.stringify(galleryUrls))
      formData.append("newFilesFirst", String(newFilesFirst))
      formData.append("expectedRevision", String(item.revision))
      formData.append("specifications", JSON.stringify(specifications))
      files.forEach((image) => formData.append("images", image))
      const { data: uploadData, error: uploadError } =
        await supabase.functions.invoke("upload-product-image", {
          body: formData,
        })

      if (uploadError) {
        let detail = uploadError.message
        if ("context" in uploadError) {
          try {
            const payload = await (uploadError as {
              context: Response
            }).context.json()
            if (payload?.error) detail = payload.error
          } catch {
            // Keep the Supabase client error when the response is not JSON.
          }
        }
        throw new Error(detail)
      }
      if (!Array.isArray(uploadData?.imageUrls))
        throw new Error("Máy chủ không trả về thư viện ảnh")

      await onSaved()
      setFiles([])
      setNewFilesFirst(false)
      setSaveState({ kind: "saved" })
    } catch (error) {
      const message =
        error instanceof Error ? error.message.replace(/\.$/, "") : "Lỗi không xác định"
      setSaveState({ kind: "error", message })
    }
  }

  const statusText =
    saveState.kind === "saving"
      ? files.length
        ? `Đang tải ${files.length} ảnh lên…`
        : "Đang lưu…"
      : saveState.kind === "saved"
        ? "Đã lưu"
        : saveState.kind === "error"
          ? saveState.message
          : isDirty
            ? "Chưa lưu"
            : ""

  return (
    <article className={`admin-product-card${isVisible ? "" : " is-hidden"}${isDirty ? " is-dirty" : ""}`}>
      <div
        className={`admin-media${dragging ? " is-dragging" : ""}`}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          void addFiles(Array.from(event.dataTransfer.files))
        }}
      >
        <div className="admin-media-cover">
          {coverUrl ? (
            <img src={coverUrl} alt={`Ảnh bìa ${item.title}`} loading="lazy" decoding="async" />
          ) : (
            <span className="admin-media-empty">
              <Icon name="image" size={18} />
              Chưa có ảnh
            </span>
          )}
        </div>
        <div className="admin-gallery" aria-label={`Thư viện ảnh ${item.title}`}>
          {galleryUrls.map((url, index) => (
            <div className={index === 0 && !newFilesFirst ? "is-cover" : ""} key={url}>
              <button
                type="button"
                className="admin-gallery-image"
                onClick={() => {
                  setGalleryUrls((current) => moveGalleryImageToFront(current, index))
                  setNewFilesFirst(false)
                }}
                title="Đặt làm ảnh bìa"
                aria-label={`Đặt ảnh ${index + 1} làm ảnh bìa`}
              >
                <img src={url} alt="" loading="lazy" decoding="async" />
              </button>
              <button
                type="button"
                className="admin-gallery-remove"
                onClick={() =>
                  setGalleryUrls((current) => current.filter((_, itemIndex) => itemIndex !== index))
                }
                title="Bỏ ảnh"
                aria-label={`Bỏ ảnh ${index + 1}`}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          ))}
          {pendingPreviewUrls.map((url, index) => (
            <div
              className={`is-new${index === 0 && newFilesFirst ? " is-cover" : ""}`}
              key={url}
            >
              <button
                type="button"
                className="admin-gallery-image"
                onClick={() => {
                  setFiles((current) => moveGalleryImageToFront(current, index))
                  setNewFilesFirst(true)
                }}
                title="Đặt làm ảnh bìa"
                aria-label={`Đặt ảnh mới ${index + 1} làm ảnh bìa`}
              >
                <img src={url} alt="" />
              </button>
              <button
                type="button"
                className="admin-gallery-remove"
                onClick={() =>
                  setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))
                }
                title="Bỏ ảnh"
                aria-label={`Bỏ ảnh mới ${index + 1}`}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          ))}
          {totalImages < MAX_PRODUCT_GALLERY_IMAGES && (
            <button
              type="button"
              className="admin-gallery-add"
              onClick={() => fileInputRef.current?.click()}
              disabled={preparing || saving}
            >
              <Icon name="plus" size={16} />
              {preparing ? "Đang xử lý…" : "Thêm ảnh"}
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*"
            hidden
            onChange={(event) => {
              void addFiles(Array.from(event.target.files ?? []))
              event.target.value = ""
            }}
          />
        </div>
        <div className="admin-media-meta">
          <span>Ảnh {totalImages}/{MAX_PRODUCT_GALLERY_IMAGES}</span>
          {notice && <span className="admin-media-notice">{notice}</span>}
        </div>
      </div>

      <div className="admin-product-fields">
        <div className="admin-card-head">
          <div>
            <h3>{item.title}</h3>
            {item.subtitle && <small>{item.subtitle}</small>}
          </div>
          <label className="admin-switch">
            <input
              type="checkbox"
              checked={isVisible}
              onChange={(event) => setIsVisible(event.target.checked)}
            />
            <span aria-hidden="true" />
            {isVisible ? "Hiển thị" : "Đang ẩn"}
          </label>
        </div>

        <label className="admin-price-field">
          Giá hiển thị
          <input
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            maxLength={50}
            placeholder="820.000 ₫ hoặc Liên hệ"
          />
        </label>

        <fieldset className="admin-specifications">
          <legend>Thông số</legend>
          {SPECIFICATION_FIELDS.map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                value={specifications[key]}
                maxLength={120}
                onChange={(event) =>
                  setSpecifications((current) => ({
                    ...current,
                    [key]: event.target.value,
                  }))
                }
              />
            </label>
          ))}
        </fieldset>

        <div className="admin-card-actions">
          <p
            role="status"
            className={`admin-save-text is-${saveState.kind === "idle" && isDirty ? "dirty" : saveState.kind}`}
          >
            {statusText}
          </p>
          <button type="button" onClick={handleSave} disabled={!isDirty || saving || preparing}>
            <Icon name="check" size={16} />
            {saving ? "Đang lưu" : "Lưu"}
          </button>
        </div>
      </div>
    </article>
  )
}

function AdminLogin({ onSignedIn }: { onSignedIn: (user: User) => void }) {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [status, setStatus] = useState("")
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setSubmitting(true)
    setStatus("")

    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    })

    if (error || !data.user) {
      setStatus("Email hoặc mật khẩu không đúng.")
    } else {
      onSignedIn(data.user)
    }

    setSubmitting(false)
  }

  return (
    <main className="admin-shell admin-login-shell">
      <form className="admin-login-card" onSubmit={handleSubmit}>
        <p className="admin-kicker">Khu vực nội bộ</p>
        <h1>Quản trị sản phẩm</h1>
        <p>Trang này không xuất hiện trên website khách hàng.</p>
        <label>
          Email quản trị
          <input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label>
          Mật khẩu
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <button type="submit" disabled={submitting}>
          {submitting ? "Đang đăng nhập…" : "Đăng nhập"}
        </button>
        {status && (
          <p className="admin-error" role="alert">
            {status}
          </p>
        )}
      </form>
    </main>
  )
}

export default function AdminCatalog() {
  const { adminProducts, settings, getVariants, refresh, loading, error } =
    useCatalog()
  const [user, setUser] = useState<User | null>(null)
  const [checkingSession, setCheckingSession] = useState(true)
  const [isAdmin, setIsAdmin] = useState(false)
  const [accessStatus, setAccessStatus] = useState("")
  const [activeTab, setActiveTab] = useState<"products" | "content" | "reviews">(
    "products",
  )

  const verifyAdmin = async (nextUser: User | null) => {
    setUser(nextUser)
    setIsAdmin(false)

    if (!nextUser) {
      setCheckingSession(false)
      return
    }

    const { data, error: membershipError } = await supabase
      .from("admin_users")
      .select("user_id")
      .eq("user_id", nextUser.id)
      .maybeSingle()

    if (membershipError || !data) {
      setAccessStatus(
        "Tài khoản này chưa được cấp quyền quản trị hoặc migration chưa được chạy.",
      )
    } else {
      setIsAdmin(true)
      setAccessStatus("")
      await refresh()
    }

    setCheckingSession(false)
  }

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      void verifyAdmin(data.session?.user ?? null)
    })

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        window.setTimeout(() => {
          void verifyAdmin(session?.user ?? null)
        }, 0)
      },
    )

    return () => listener.subscription.unsubscribe()
  }, [])

  const editorGroups = useMemo<EditorGroup[]>(() => {
    return adminProducts.map((product) => {
      const productSetting = settings.find(
        (setting) => setting.productKey === product.id,
      )
      const productItem: EditorItem = {
        key: product.id,
        title: "Sản phẩm chính",
        subtitle: "",
        price: product.price,
        imageUrl: productSetting?.imageUrl ?? null,
        imageUrls: productSetting?.imageUrls ?? [],
        previewImageUrl: product.image,
        isVisible: productSetting?.isVisible ?? false,
        revision: productSetting?.revision ?? 0,
        specifications: product.specifications,
      }
      const variantItems = getVariants(product, true).map((variant) => ({
        key: `${product.id}-${variant.id}`,
        title: variant.name,
        subtitle: variant.finish,
        price: variant.price,
        imageUrl: variant.imageUrl || null,
        imageUrls: variant.imageUrls,
        previewImageUrl: variant.imageUrl || product.image,
        isVisible: variant.isVisible,
        revision:
          settings.find(
            (setting) => setting.productKey === `${product.id}-${variant.id}`,
          )?.revision ?? 0,
        specifications: variant.specifications ?? product.specifications,
        variant,
      }))

      return { id: product.id, name: product.name, items: [productItem, ...variantItems] }
    })
  }, [adminProducts, settings, getVariants])

  if (checkingSession) {
    return (
      <main className="admin-shell admin-state">
        Đang kiểm tra phiên đăng nhập…
      </main>
    )
  }

  if (!user) {
    return <AdminLogin onSignedIn={(nextUser) => void verifyAdmin(nextUser)} />
  }

  if (!isAdmin) {
    return (
      <main className="admin-shell admin-state">
        <h1>Chưa có quyền quản trị</h1>
        <p>{accessStatus}</p>
        <button type="button" onClick={() => void supabase.auth.signOut()}>
          Đăng xuất
        </button>
      </main>
    )
  }

  return (
    <main className="admin-shell">
      <header className="admin-header">
        <div>
          <p className="admin-kicker">Kiến Tích Việt</p>
          <h1>Quản trị website</h1>
        </div>
        <div className="admin-header-actions">
          <a href="/" target="_blank" rel="noreferrer">
            Xem trang khách
          </a>
          <button type="button" onClick={() => void supabase.auth.signOut()}>
            Đăng xuất
          </button>
        </div>
      </header>

      <nav className="admin-tabs" aria-label="Chức năng quản trị">
        <button
          className={activeTab === "products" ? "active" : ""}
          onClick={() => setActiveTab("products")}
        >
          Sản phẩm
        </button>
        <button
          className={activeTab === "content" ? "active" : ""}
          onClick={() => setActiveTab("content")}
        >
          Nội dung website
        </button>
        <button
          className={activeTab === "reviews" ? "active" : ""}
          onClick={() => setActiveTab("reviews")}
        >
          Đánh giá
        </button>
      </nav>

      {activeTab === "products" && error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {activeTab === "products" &&
        (loading ? (
          <p>Đang tải danh mục…</p>
        ) : (
          <div className="admin-catalog">
            {editorGroups.map((group) => (
              <section className="admin-group" key={group.id} aria-label={group.name}>
                <header className="admin-group-head">
                  <h2>{group.name}</h2>
                  <span>Phiên bản {group.items.length - 1}</span>
                </header>
                <div className="admin-group-list">
                  {group.items.map((item) => (
                    <CatalogEditorCard
                      key={item.key}
                      item={item}
                      onSaved={() => refresh(false)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ))}
      {activeTab === "content" && <AdminContentEditor user={user} />}
      {activeTab === "reviews" && <AdminReviews />}
    </main>
  )
}
