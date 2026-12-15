import { useEffect, useRef, useState } from "react";
import { Extension, Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import Image from "@tiptap/extension-image";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { API_URL } from "../../api/client.js";

const DOCUMENT_FONT_SIZE_SCALE = 14 / 11;
const DOCUMENT_FONT_SIZE_ATTRIBUTE = "data-idoc-font-size";
const PAGE_HEIGHT_PX = 297 * (96 / 25.4);
const PAGE_CONTENT_HEIGHT_PX = (297 - 2 * 25.4) * (96 / 25.4);
export const PAGE_GAP_PX = 24;
const pageLayoutKey = new PluginKey("pageLayout");

export const FONT_FAMILIES = ["Arial", "Georgia", "Times New Roman", "Verdana", "Courier New"];

// Chức năng: Chuẩn bị hoặc chuyển đổi `renderFontSize` (render Font Size) trong ứng dụng.
function renderFontSize(value, fontFamily) {
  const scale = !fontFamily || /times new roman/i.test(fontFamily)
    ? DOCUMENT_FONT_SIZE_SCALE
    : 1;
  const numericSize = /^(\d+(?:\.\d+)?)(?:px|pt)$/i.exec(value);
  const points = numericSize
    ? `${(Number(numericSize[1]) * scale).toFixed(2)}pt`
    : value;

  return {
    style: `font-size: ${points}`,
    [DOCUMENT_FONT_SIZE_ATTRIBUTE]: value,
  };
}

export const FontSize = Extension.create({
  name: "fontSize",
  addGlobalAttributes() {
    return [{
      types: ["textStyle"],
      attributes: {
        fontSize: {
          default: null,
          parseHTML: (element) => (
            element.getAttribute(DOCUMENT_FONT_SIZE_ATTRIBUTE)
            || element.style.fontSize
            || null
          ),
          renderHTML: (attributes) => attributes.fontSize
            ? renderFontSize(attributes.fontSize, attributes.fontFamily)
            : {},
        },
      },
    }];
  },
});

export const ListItemFormatting = Extension.create({
  name: "listItemFormatting",
  addGlobalAttributes() {
    return [{
      types: ["listItem"],
      attributes: {
        fontFamily: {
          default: null,
          parseHTML: (element) => element.style.fontFamily || null,
          renderHTML: (attributes) => attributes.fontFamily
            ? { style: `font-family: ${attributes.fontFamily}` }
            : {},
        },
        fontSize: {
          default: null,
          parseHTML: (element) => (
            element.getAttribute(DOCUMENT_FONT_SIZE_ATTRIBUTE)
            || element.style.fontSize
            || null
          ),
          renderHTML: (attributes) => attributes.fontSize
            ? renderFontSize(attributes.fontSize, attributes.fontFamily)
            : {},
        },
      },
    }];
  },
});

export const LineSpacing = Extension.create({
  name: "lineSpacing",
  addGlobalAttributes() {
    return [{
      types: ["paragraph", "heading"],
      attributes: {
        lineSpacing: {
          default: null,
          parseHTML: (element) => element.style.lineHeight || null,
          renderHTML: (attributes) => (attributes.lineSpacing
            ? { style: `line-height: ${attributes.lineSpacing}` }
            : {}),
        },
      },
    }];
  },
});

export const ParagraphIndent = Extension.create({
  name: "paragraphIndent",
  addGlobalAttributes() {
    return [{
      types: ["paragraph", "heading"],
      attributes: {
        paragraphIndent: {
          default: null,
          parseHTML: (element) => {
            const left = Number(element.getAttribute("data-indent-left")) || 0;
            const firstLine = Number(element.getAttribute("data-indent-first-line")) || 0;
            const right = Number(element.getAttribute("data-indent-right")) || 0;
            return left || firstLine || right ? { left, firstLine, right } : null;
          },
          renderHTML: ({ paragraphIndent }) => {
            if (!paragraphIndent) return {};
            const left = Number(paragraphIndent.left) || 0;
            const firstLine = Number(paragraphIndent.firstLine) || 0;
            const right = Number(paragraphIndent.right) || 0;
            return {
              "data-indent-left": left,
              "data-indent-first-line": firstLine,
              "data-indent-right": right,
              style: `margin-left: ${left}mm; margin-right: ${right}mm; text-indent: ${firstLine}mm`,
            };
          },
        },
      },
    }];
  },
});

// Chức năng: Cập nhật hoặc áp dụng `applyParagraphIndent` (apply Paragraph Indent) trong ứng dụng.
export function applyParagraphIndent(editor, paragraphIndent) {
  const { state } = editor;
  const transaction = state.tr;
  // Chức năng: Cập nhật hoặc áp dụng `updateNode` (update Node) trong ứng dụng.
  const updateNode = (node, position) => {
    if (!["paragraph", "heading"].includes(node.type.name)) return;
    transaction.setNodeMarkup(position, undefined, {
      ...node.attrs,
      paragraphIndent,
    });
  };

  if (state.selection.empty) {
    const { $from } = state.selection;
    if (["paragraph", "heading"].includes($from.parent.type.name)) {
      updateNode($from.parent, $from.before($from.depth));
    }
  } else {
    state.doc.nodesBetween(
      state.selection.from,
      state.selection.to,
      updateNode,
    );
  }

  if (transaction.docChanged) editor.view.dispatch(transaction);
}

export const PageLayout = Extension.create({
  name: "pageLayout",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: pageLayoutKey,
        state: {
          init: () => DecorationSet.empty,
          apply(transaction, decorations) {
            const nextDecorations = transaction.getMeta(pageLayoutKey);
            return nextDecorations || decorations.map(transaction.mapping, transaction.doc);
          },
        },
        props: {
          decorations: (state) => pageLayoutKey.getState(state),
          handleDOMEvents: {
            mousedown(_view, event) {
              const target = event.target;
              if (!(target instanceof Element) || !target.closest(".page-break-spacer")) {
                return false;
              }
              event.preventDefault();
              return true;
            },
          },
        },
        view: (view) => {
          let frame = 0;
          let lastSignature = "";

          // Chức năng: Cập nhật hoặc áp dụng `updatePageBreaks` (update Page Breaks) trong ứng dụng.
          const updatePageBreaks = () => {
            frame = 0;
            const breaks = [];
            let usedHeight = 0;
            const children = [];
            view.state.doc.forEach((node) => children.push(node));

            view.state.doc.forEach((node, offset, index) => {
              const element = view.nodeDOM(offset);
              if (node.type.name === "pageBreak") {
                const hasContentAfterBreak = children
                  .slice(index + 1)
                  .some((child) => (
                    child.type.name !== "pageBreak"
                    && (child.textContent.trim().length > 0 || child.type.name === "image")
                  ));
                if (!hasContentAfterBreak) return;
                breaks.push({
                  offset,
                  height: Math.max(
                    PAGE_GAP_PX,
                    PAGE_HEIGHT_PX + PAGE_GAP_PX - usedHeight,
                  ),
                });
                usedHeight = 0;
                return;
              }
              if (!(element instanceof HTMLElement)) return;

              const style = window.getComputedStyle(element);
              const height = element.getBoundingClientRect().height
                + (Number.parseFloat(style.marginTop) || 0)
                + (Number.parseFloat(style.marginBottom) || 0);
              if (usedHeight > 0 && usedHeight + height > PAGE_CONTENT_HEIGHT_PX) {
                breaks.push({
                  offset,
                  height: Math.max(PAGE_GAP_PX, PAGE_HEIGHT_PX + PAGE_GAP_PX - usedHeight),
                });
                usedHeight = 0;
              }
              usedHeight += height;
            });

            const signature = breaks
              .map(({ offset, height }) => `${offset}:${Math.round(height)}`)
              .join(",");
            const pageCount = breaks.length + 1;
            const nextSignature = `${pageCount}|${signature}`;
            if (nextSignature === lastSignature) return;
            lastSignature = nextSignature;

            const paper = view.dom.closest(".paper");
            if (paper instanceof HTMLElement) {
              paper.style.minHeight = `${297 * pageCount}mm`;
              paper.style.height = `calc(${297 * pageCount}mm + ${(pageCount - 1) * 24}px)`;
              paper.style.backgroundColor = "#e8eaed";
              paper.style.backgroundImage =
                "linear-gradient(to bottom, transparent calc(297mm - 1px), #dfe1e5 297mm, transparent calc(297mm + 1px)), "
                + "repeating-linear-gradient(to bottom, #fff 0, #fff 297mm, #e8eaed 297mm, #e8eaed calc(297mm + 24px))";
              paper.style.backgroundSize = "100% calc(297mm + 24px)";
              paper.style.backgroundRepeat = "repeat-y";
            }

            const decorations = breaks.map(({ offset, height }) => Decoration.widget(
              offset,
              () => {
                const spacer = document.createElement("div");
                spacer.className = "page-break-spacer";
                spacer.contentEditable = "false";
                spacer.setAttribute("aria-hidden", "true");
                spacer.style.height = `${height}px`;
                return spacer;
              },
              { key: `page-break-${offset}`, side: -1 },
            ));
            view.dispatch(view.state.tr.setMeta(
              pageLayoutKey,
              DecorationSet.create(view.state.doc, decorations),
            ));
          };

          // Chức năng: Thực hiện `scheduleUpdate` (schedule Update) trong ứng dụng.
          const scheduleUpdate = () => {
            window.cancelAnimationFrame(frame);
            frame = window.requestAnimationFrame(updatePageBreaks);
          };
          const resizeObserver = typeof ResizeObserver === "undefined"
            ? null
            : new ResizeObserver(scheduleUpdate);

          resizeObserver?.observe(view.dom);
          view.dom.addEventListener("load", scheduleUpdate, true);
          window.addEventListener("resize", scheduleUpdate);
          scheduleUpdate();

          return {
            update(updatedView, previousState) {
              if (updatedView.state.doc !== previousState.doc) scheduleUpdate();
            },
            destroy() {
              window.cancelAnimationFrame(frame);
              resizeObserver?.disconnect();
              view.dom.removeEventListener("load", scheduleUpdate, true);
              window.removeEventListener("resize", scheduleUpdate);
            },
          };
        },
      }),
    ];
  },
});

export const PageBreak = Node.create({
  name: "pageBreak",
  group: "block",
  atom: true,
  selectable: false,
  defining: true,
  parseHTML() {
    return [{ tag: 'div[data-page-break="true"]' }];
  },
  renderHTML() {
    return ["div", { "data-page-break": "true", class: "manual-page-break" }];
  },
  addKeyboardShortcuts() {
    return {
      "Mod-Enter": () => this.editor.chain()
        .focus()
        .insertContent({ type: "pageBreak" })
        .insertContent({ type: "paragraph" })
        .run(),
    };
  },
});

// Chức năng: Chuẩn bị hoặc chuyển đổi `colorForUser` (color For User) trong ứng dụng.
export function colorForUser(name) {
  let hash = 2166136261;
  for (const character of name || "user") {
    hash = Math.imul(hash ^ character.codePointAt(0), 16777619) >>> 0;
  }
  return `hsl(${hash % 360}, 72%, 42%)`;
}

// Chức năng: Chuẩn bị hoặc chuyển đổi `renderCollaborativeCursor` (render Collaborative Cursor) trong ứng dụng.
export function renderCollaborativeCursor(user) {
  const name = user.name || "Người dùng";
  const color = user.color || colorForUser(name);
  const caret = document.createElement("span");
  caret.classList.add("collaboration-cursor__caret");
  caret.style.borderColor = color;
  caret.setAttribute("aria-label", `Con trỏ của ${name}`);

  const label = document.createElement("span");
  label.classList.add("collaboration-cursor__label");
  label.style.backgroundColor = color;
  label.textContent = name;
  caret.append(label);
  return caret;
}

// Chức năng: Chuẩn bị hoặc chuyển đổi `initialContentAsHtml` (initial Content As Html) trong ứng dụng.
export function initialContentAsHtml(content) {
  const value = content || "";
  if (!value) return "";
  if (/<\/?[a-z][\s\S]*>/i.test(value)) {
    const parsedContent = new DOMParser().parseFromString(value, "text/html");
    parsedContent.querySelectorAll("img[data-image-id]").forEach((image) => {
      image.setAttribute("src", "about:blank");
    });
    return parsedContent.body.innerHTML;
  }
  return value
    .split(/\r?\n/)
    .map((line) => `<p>${line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</p>`)
    .join("");
}

const IMAGE_RESIZE_HANDLES = [
  { position: "top-left", label: "góc trên trái", directionX: -1, directionY: -1 },
  { position: "top-right", label: "góc trên phải", directionX: 1, directionY: -1 },
  { position: "middle-left", label: "cạnh trái", directionX: -1, directionY: 0 },
  { position: "middle-right", label: "cạnh phải", directionX: 1, directionY: 0 },
  { position: "middle-top", label: "cạnh trên", directionX: 0, directionY: -1 },
  { position: "bottom-left", label: "góc dưới trái", directionX: -1, directionY: 1 },
  { position: "middle-bottom", label: "cạnh dưới", directionX: 0, directionY: 1 },
  { position: "bottom-right", label: "góc dưới phải", directionX: 1, directionY: 1 },
];

// Chức năng: Lấy hoặc đọc `getResizedImageSize` (get Resized Image Size) trong ứng dụng.
function getResizedImageSize(drag, pointerX, pointerY) {
  const width = drag.directionX
    ? drag.startWidth + (pointerX - drag.startX) * drag.directionX
    : drag.startWidth;
  const height = drag.directionY
    ? drag.startHeight + (pointerY - drag.startY) * drag.directionY
    : drag.startHeight;

  return {
    width: Math.round(Math.max(48, Math.min(drag.maxWidth, width))),
    height: Math.round(Math.max(48, Math.min(drag.maxHeight, height))),
  };
}

// Chức năng: Kiểm tra hoặc xác thực `AuthenticatedImageNodeView` (Authenticated Image Node View) trong ứng dụng.
function AuthenticatedImageNodeView({
  node,
  extension,
  selected,
  deleteNode,
  updateAttributes,
}) {
  const [imageUrl, setImageUrl] = useState("");
  const [loadError, setLoadError] = useState("");
  const [resizingSize, setResizingSize] = useState(null);
  const resizeRef = useRef(null);
  const assetId = node.attrs.assetId;
  const token = extension.options.token;
  const onAuthenticationExpired = extension.options.onAuthenticationExpired;
  const imageWidth = resizingSize?.width ?? node.attrs.width;
  const imageHeight = resizingSize?.height ?? node.attrs.height;

  // Chức năng: Tạo hoặc thiết lập `startResize` (start Resize) trong ứng dụng.
  function startResize(event, handle) {
    event.preventDefault();
    event.stopPropagation();
    const image = event.currentTarget.closest(".document-image-block")?.querySelector("img");
    if (!image) return;

    const bounds = image.getBoundingClientRect();
    const editor = image.closest(".ProseMirror");
    resizeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startWidth: bounds.width,
      startHeight: bounds.height,
      directionX: handle.directionX,
      directionY: handle.directionY,
      maxWidth: editor instanceof HTMLElement ? editor.clientWidth : bounds.width,
      maxHeight: PAGE_CONTENT_HEIGHT_PX - 36,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizingSize({ width: bounds.width, height: bounds.height });
  }

  // Chức năng: Cập nhật hoặc áp dụng `moveResize` (move Resize) trong ứng dụng.
  function moveResize(event) {
    const drag = resizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setResizingSize(getResizedImageSize(drag, event.clientX, event.clientY));
  }

  // Chức năng: Xử lý `finishResize` (finish Resize) trong ứng dụng.
  function finishResize(event) {
    const drag = resizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const size = getResizedImageSize(drag, event.clientX, event.clientY);
    resizeRef.current = null;
    setResizingSize(null);
    updateAttributes(size);
  }

  // Chức năng: Xóa, đóng hoặc giải phóng `cancelResize` (cancel Resize) trong ứng dụng.
  function cancelResize() {
    resizeRef.current = null;
    setResizingSize(null);
  }

  useEffect(() => {
    if (!token) {
      onAuthenticationExpired?.();
      setLoadError("Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.");
      return undefined;
    }

    let objectUrl = "";
    const controller = new AbortController();
    setImageUrl("");
    setLoadError("");

    fetch(`${API_URL}/api/images/${encodeURIComponent(assetId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          const result = await response.json().catch(() => ({}));
          if (response.status === 401) {
            extension.options.onAuthenticationExpired?.();
          }
          throw new Error(result.detail || "Không thể tải hình ảnh.");
        }
        return response.blob();
      })
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        setImageUrl(objectUrl);
      })
      .catch((error) => {
        if (error.name !== "AbortError") setLoadError(error.message);
      });

    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [assetId, onAuthenticationExpired, token]);

  return (
    <NodeViewWrapper as="figure" className={`document-image-block ${selected ? "selected" : ""}`}>
      {imageUrl ? (
        <span className="document-image-frame">
          <img
            alt={node.attrs.alt || ""}
            className={imageWidth || imageHeight ? "resized-image" : undefined}
            src={imageUrl}
            style={{
              ...(imageWidth ? { width: `${imageWidth}px` } : {}),
              ...(imageHeight ? { height: `${imageHeight}px` } : {}),
            }}
          />
          {selected && extension.options.canEdit && IMAGE_RESIZE_HANDLES.map((handle) => (
            <button
              key={handle.position}
              aria-label={`Kéo ${handle.label} để thay đổi kích thước ảnh`}
              className={`image-resize-handle image-resize-handle-${handle.position}`}
              contentEditable={false}
              onPointerDown={(event) => startResize(event, handle)}
              onPointerMove={moveResize}
              onPointerUp={finishResize}
              onPointerCancel={cancelResize}
              type="button"
            />
          ))}
          {selected && extension.options.canEdit && (
            <button
              aria-label="Xóa ảnh"
              className="remove-image-button"
              contentEditable={false}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                deleteNode();
              }}
              type="button"
            >
              ×
            </button>
          )}
        </span>
      ) : (
        <span className="image-loading" role={loadError ? "alert" : "status"}>
          {loadError || "Đang tải hình ảnh…"}
        </span>
      )}
    </NodeViewWrapper>
  );
}

export const DocumentImage = Image.extend({
  addOptions() {
    return {
      ...this.parent?.(),
      token: "",
      canEdit: false,
      onAuthenticationExpired: null,
    };
  },
  addAttributes() {
    return {
      ...this.parent?.(),
      assetId: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-image-id"),
        renderHTML: (attributes) => (attributes.assetId
          ? { "data-image-id": attributes.assetId }
          : {}),
      },
      width: {
        default: null,
        parseHTML: (element) => {
          const value = Number.parseFloat(
            element.getAttribute("data-width")
            || element.getAttribute("width")
            || element.style.width,
          );
          return Number.isFinite(value) && value > 0 ? value : null;
        },
        renderHTML: (attributes) => (
          Number.isFinite(attributes.width) && attributes.width > 0
            ? { "data-width": attributes.width, width: Math.round(attributes.width) }
            : {}
        ),
      },
      height: {
        default: null,
        parseHTML: (element) => {
          const value = Number.parseFloat(
            element.getAttribute("data-height")
            || element.getAttribute("height")
            || element.style.height,
          );
          return Number.isFinite(value) && value > 0 ? value : null;
        },
        renderHTML: (attributes) => (
          Number.isFinite(attributes.height) && attributes.height > 0
            ? { "data-height": attributes.height, height: Math.round(attributes.height) }
            : {}
        ),
      },
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(AuthenticatedImageNodeView);
  },
});

// Chức năng: Cập nhật hoặc áp dụng `applyStoredTextFormatting` (apply Stored Text Formatting) trong ứng dụng.
export function applyStoredTextFormatting(editor, formatting) {
  const requestedSize = Number(formatting.fontSize);
  const fontSize = Number.isFinite(requestedSize) && requestedSize >= 8 && requestedSize <= 96
    ? requestedSize
    : 16;
  const chain = editor.chain()
    .setFontFamily(formatting.fontFamily)
    .setColor(formatting.color)
    .setMark("textStyle", { fontSize: `${fontSize}pt` });

  for (const mark of ["bold", "italic", "underline"]) {
    if (formatting[mark]) chain.setMark(mark);
    else chain.unsetMark(mark);
  }

  chain.run();
}

// Chức năng: Chuẩn bị hoặc chuyển đổi `parseFontSize` (parse Font Size) trong ứng dụng.
function parseFontSize(value) {
  const match = /^(\d+(?:\.\d+)?)(?:px|pt)?$/i.exec(String(value || "").trim());
  return match ? String(Number(match[1])) : null;
}

// Chức năng: Lấy hoặc đọc `getEffectiveFontSize` (get Effective Font Size) trong ứng dụng.
function getEffectiveFontSize(editor, node, position, fallbackSize) {
  const textStyle = node?.marks?.find((mark) => mark.type.name === "textStyle");
  let fontSize = parseFontSize(textStyle?.attrs.fontSize);
  const $position = editor.state.doc.resolve(position);

  for (let depth = $position.depth; depth > 0 && !fontSize; depth -= 1) {
    const ancestor = $position.node(depth);
    if (ancestor.type.name === "listItem") {
      fontSize = parseFontSize(ancestor.attrs.fontSize);
    }
    if (!fontSize && ancestor.type.name === "heading") {
      fontSize = { 1: "20", 2: "16", 3: "14" }[ancestor.attrs.level] || null;
    }
  }

  return fontSize || parseFontSize(fallbackSize) || "16";
}

// Chức năng: Lấy hoặc đọc `getSelectionFontSize` (get Selection Font Size) trong ứng dụng.
export function getSelectionFontSize(editor, fallbackSize) {
  if (!editor) return null;
  const { selection } = editor.state;
  if (selection.empty) {
    const activeSize = parseFontSize(editor.getAttributes("textStyle").fontSize);
    return activeSize || getEffectiveFontSize(
      editor,
      null,
      selection.$from.pos,
      fallbackSize,
    );
  }

  let selectedSize = null;
  let hasText = false;
  let hasMixedSizes = false;
  editor.state.doc.nodesBetween(selection.from, selection.to, (node, position) => {
    if (!node.isText) return;
    const size = getEffectiveFontSize(editor, node, position, fallbackSize);
    if (!hasText) {
      selectedSize = size;
      hasText = true;
    } else if (selectedSize !== size) {
      hasMixedSizes = true;
    }
  });

  if (!hasText) return null;
  return hasMixedSizes ? "" : selectedSize;
}

// Chức năng: Cập nhật hoặc áp dụng `syncListItemFormatting` (sync List Item Formatting) trong ứng dụng.
export function syncListItemFormatting(editor) {
  const transaction = editor.state.tr;
  editor.state.doc.descendants((node, position) => {
    if (node.type.name !== "listItem") return;
    let textStyle;
    node.descendants((child) => {
      if (textStyle || !child.isText) return;
      textStyle = child.marks.find((mark) => mark.type.name === "textStyle")?.attrs;
    });
    if (!textStyle) return;

    const attributes = {};
    for (const name of ["fontFamily", "fontSize"]) {
      if (textStyle[name] && node.attrs[name] !== textStyle[name]) {
        attributes[name] = textStyle[name];
      }
    }
    if (Object.keys(attributes).length) {
      transaction.setNodeMarkup(position, undefined, { ...node.attrs, ...attributes });
    }
  });
  if (transaction.docChanged) editor.view.dispatch(transaction);
}
