import { useEffect, useRef, useState } from "react";
import { Extension, Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import Image from "@tiptap/extension-image";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { API_URL } from "../../api/client.js";

const DOCUMENT_FONT_SIZE_ATTRIBUTE = "data-idoc-font-size";
const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;
export const A4_MARGIN_MM = 25.4;
export const A4_CONTENT_WIDTH_MM = A4_WIDTH_MM - 2 * A4_MARGIN_MM;
const PAGE_HEIGHT_PX = A4_HEIGHT_MM * (96 / 25.4);
export const PAGE_GAP_PX = 24;
const PAGE_MARGIN_PX = A4_MARGIN_MM * (96 / 25.4);
const PAGE_LAYOUT_TOLERANCE_PX = 2;
const PAGE_CYCLE_PX = PAGE_HEIGHT_PX + PAGE_GAP_PX;
const MAX_IMAGE_WIDTH_MM = A4_CONTENT_WIDTH_MM;
const pageLayoutKey = new PluginKey("pageLayout");

export const FONT_FAMILIES = ["Arial", "Georgia", "Times New Roman", "Verdana", "Courier New"];

function renderFontSize(value) {
  /** Tạo thuộc tính HTML giữ cỡ chữ gốc và quy đổi px sang pt. */
  const numericSize = /^(\d+(?:\.\d+)?)(px|pt)$/i.exec(String(value));
  const points = numericSize
    ? `${(Number(numericSize[1]) * (numericSize[2].toLowerCase() === "px" ? 0.75 : 1)).toFixed(2)}pt`
    : value;

  return {
    style: `font-size: ${points}`,
    [DOCUMENT_FONT_SIZE_ATTRIBUTE]: value,
  };
}

export const FontSize = Extension.create({
  name: "fontSize",
  addGlobalAttributes() {
    /** Đăng ký thuộc tính cỡ chữ cho mark textStyle. */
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
            ? renderFontSize(attributes.fontSize)
            : {},
        },
      },
    }];
  },
});

export const ListItemFormatting = Extension.create({
  name: "listItemFormatting",
  addGlobalAttributes() {
    /** Lưu font và cỡ chữ trực tiếp trên từng mục danh sách. */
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
            ? renderFontSize(attributes.fontSize)
            : {},
        },
      },
    }];
  },
});

export const LineSpacing = Extension.create({
  name: "lineSpacing",
  addGlobalAttributes() {
    /** Đăng ký thuộc tính giãn dòng cho đoạn văn và tiêu đề. */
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
    /** Lưu các giá trị lề và thụt dòng trên đoạn văn/tiêu đề. */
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

export function applyParagraphIndent(editor, paragraphIndent) {
  /** Áp dụng lề cho đoạn hiện tại hoặc mọi đoạn trong vùng chọn. */
  const { state } = editor;
  const transaction = state.tr;
  const updateNode = (node, position) => {
    /** Cập nhật thuộc tính lề cho một nút văn bản phù hợp. */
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
    /** Tính và cập nhật ngắt trang trực quan theo bố cục A4. */
    return [
      new Plugin({
        key: pageLayoutKey,
        state: {
          init: () => DecorationSet.empty,
          apply(transaction, decorations) {
            /** Giữ decoration hiện tại hoặc ánh xạ qua transaction mới. */
            const nextDecorations = transaction.getMeta(pageLayoutKey);
            return nextDecorations || decorations.map(transaction.mapping, transaction.doc);
          },
        },
        props: {
          /** Cung cấp decoration ngắt trang cho ProseMirror. */
          decorations: (state) => pageLayoutKey.getState(state),
        },
        view: (view) => {
          let frame = 0;
          let lastSignature = "";

          const updatePageBreaks = () => {
            /** Tính vị trí ngắt trang dựa trên tọa độ các dòng nội dung. */
            frame = 0;
            const paper = view.dom.closest(".paper");
            if (!(paper instanceof HTMLElement)) return;
            const paperTop = paper.getBoundingClientRect().top;
            const candidatesByOffset = new Map();
            const addCandidate = (offset, top, bottom) => {
              /** Ghi nhận vị trí văn bản có thể đặt ngắt trang. */
              candidatesByOffset.set(offset, { offset, top, bottom });
            };

            view.state.doc.descendants((node, offset) => {
              if (node.type.name === "pageBreak") return false;
              if (node.isTextblock) {
                const contentStart = offset + 1;
                const contentEnd = offset + node.nodeSize - 1;
                if (contentStart >= contentEnd) {
                  const element = view.nodeDOM(offset);
                  if (element instanceof HTMLElement) {
                    const rect = element.getBoundingClientRect();
                    addCandidate(offset, rect.top, rect.bottom);
                  }
                  return false;
                }

                let lineStart = contentStart;
                while (lineStart < contentEnd) {
                  const line = view.coordsAtPos(lineStart, 1);
                  addCandidate(lineStart, line.top, line.bottom);

                  let low = lineStart + 1;
                  let high = contentEnd;
                  while (low < high) {
                    const middle = Math.floor((low + high) / 2);
                    if (view.coordsAtPos(middle, 1).top <= line.top + 0.5) {
                      low = middle + 1;
                    } else {
                      high = middle;
                    }
                  }
                  lineStart = low;
                }
                return false;
              }

              if (node.isLeaf && node.isBlock) {
                const element = view.nodeDOM(offset);
                if (element instanceof HTMLElement) {
                  const rect = element.getBoundingClientRect();
                  addCandidate(offset, rect.top, rect.bottom);
                }
              }
              return true;
            });

            const currentDecorations = pageLayoutKey.getState(view.state);
            const currentBreaks = new Map();
            currentDecorations?.find().forEach((decoration) => {
              if (decoration.spec.pageLayoutBreak) {
                currentBreaks.set(decoration.from, decoration.spec.height);
                if (!candidatesByOffset.has(decoration.from)) {
                  const line = view.coordsAtPos(decoration.from, 1);
                  addCandidate(decoration.from, line.top, line.bottom);
                }
              }
            });

            const breaks = [];
            let insertedHeight = 0;
            Array.from(candidatesByOffset.values())
              .sort((left, right) => left.offset - right.offset)
              .forEach((candidate) => {
                const oldHeight = currentBreaks.get(candidate.offset) || 0;
                const top = candidate.top - paperTop - oldHeight + insertedHeight;
                const bottom = candidate.bottom - paperTop - oldHeight + insertedHeight;
                const pageIndex = Math.max(0, Math.floor(top / PAGE_CYCLE_PX));
                const pageTop = pageIndex * PAGE_CYCLE_PX;
                const contentTop = pageTop + PAGE_MARGIN_PX;
                const contentBottom = pageTop + PAGE_HEIGHT_PX - PAGE_MARGIN_PX;
                let height = 0;

                if (
                  top < contentTop - PAGE_LAYOUT_TOLERANCE_PX
                  || bottom > contentBottom + PAGE_LAYOUT_TOLERANCE_PX
                ) {
                  height = Math.max(0, pageTop + PAGE_CYCLE_PX + PAGE_MARGIN_PX - top);
                  if (height) {
                    breaks.push({ offset: candidate.offset, height });
                  }
                }
                insertedHeight += height - oldHeight;
              });

            const signature = breaks
              .map(({ offset, height }) => `${offset}:${Math.round(height)}`)
              .join(",");
            const pageCount = breaks.length + 1;
            const nextSignature = `${pageCount}|${signature}`;
            if (nextSignature === lastSignature) return;
            lastSignature = nextSignature;

            paper.style.minHeight = `calc(${A4_HEIGHT_MM * pageCount}mm + ${(pageCount - 1) * PAGE_GAP_PX}px)`;
            paper.style.height = `calc(${A4_HEIGHT_MM * pageCount}mm + ${(pageCount - 1) * PAGE_GAP_PX}px)`;
            paper.style.backgroundColor = "#e8eaed";
            paper.style.backgroundImage = "none";
            const pageLayer = paper.querySelector(".paper-page-layer");
            if (pageLayer instanceof HTMLElement) {
              while (pageLayer.children.length < pageCount) {
                const page = document.createElement("div");
                page.className = "paper-page";
                pageLayer.append(page);
              }
              while (pageLayer.children.length > pageCount) {
                pageLayer.lastElementChild?.remove();
              }
              Array.from(pageLayer.children).forEach((page, index) => {
                if (page instanceof HTMLElement) {
                  page.style.top = `${index * PAGE_CYCLE_PX}px`;
                }
              });
            }

            const decorations = breaks.map(({ offset, height }) => Decoration.widget(
              offset,
              () => {
                const spacer = document.createElement("span");
                spacer.className = "page-break-spacer";
                spacer.contentEditable = "false";
                spacer.setAttribute("aria-hidden", "true");
                spacer.style.height = `${height}px`;
                return spacer;
              },
              {
                key: `page-break-${offset}-${Math.round(height)}`,
                pageLayoutBreak: true,
                height,
                side: -1,
              },
            ));
            view.dispatch(view.state.tr.setMeta(
              pageLayoutKey,
              DecorationSet.create(view.state.doc, decorations),
            ));
            frame = window.requestAnimationFrame(updatePageBreaks);
          };

          const scheduleUpdate = () => {
            /** Gom các lần đo bố cục vào một animation frame. */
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
              /** Tính lại ngắt trang khi nội dung tài liệu thay đổi. */
              if (updatedView.state.doc !== previousState.doc) scheduleUpdate();
            },
            destroy() {
              /** Hủy observer và event listener khi plugin bị gỡ. */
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
    /** Nhận diện ngắt trang thủ công khi đọc HTML. */
    return [{ tag: 'div[data-page-break="true"]' }];
  },
  renderHTML() {
    /** Tạo phần tử HTML biểu diễn ngắt trang thủ công. */
    return ["div", { "data-page-break": "true", class: "manual-page-break" }];
  },
});

export function colorForUser(name) {
  /** Tạo màu con trỏ ổn định từ tên người dùng. */
  let hash = 2166136261;
  for (const character of name || "user") {
    hash = Math.imul(hash ^ character.codePointAt(0), 16777619) >>> 0;
  }
  return `hsl(${hash % 360}, 72%, 42%)`;
}

export function renderCollaborativeCursor(user) {
  /** Tạo phần tử caret và nhãn cho con trỏ cộng tác. */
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

export function initialContentAsHtml(content) {
  /** Chuẩn hóa nội dung cũ thành HTML và vô hiệu hóa URL ảnh nội tuyến. */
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

function AuthenticatedImageNodeView({
  node,
  extension,
  selected,
  deleteNode,
  updateAttributes,
}) {
  /** Hiển thị ảnh có xác thực và hỗ trợ thay đổi kích thước trong editor. */
  const [imageUrl, setImageUrl] = useState("");
  const [loadError, setLoadError] = useState("");
  const [previewWidth, setPreviewWidth] = useState(null);
  const resizeStartRef = useRef(null);
  const imageRef = useRef(null);
  const assetId = node.attrs.assetId;
  const token = extension.options.token;
  const onAuthenticationExpired = extension.options.onAuthenticationExpired;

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
      <div className="document-image-frame">
        {imageUrl ? (
          <img
            alt={node.attrs.alt || ""}
            draggable="false"
            ref={imageRef}
            src={imageUrl}
            style={previewWidth || node.attrs.imageWidthMm
              ? { width: `${previewWidth || node.attrs.imageWidthMm}mm` }
              : undefined}
          />
        ) : (
          <span className="image-loading" role={loadError ? "alert" : "status"}>
            {loadError || "Đang tải hình ảnh…"}
          </span>
        )}
        {selected && extension.options.canEdit && (
          <>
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
            {imageUrl && (
              <button
                aria-label="Thay đổi kích thước ảnh"
                className="resize-image-handle"
                contentEditable={false}
                onPointerDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const width = imageRef.current?.getBoundingClientRect().width || 0;
                  resizeStartRef.current = {
                    pointerId: event.pointerId,
                    startX: event.clientX,
                    startWidth: node.attrs.imageWidthMm
                      || width * (25.4 / 96),
                  };
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={(event) => {
                  const start = resizeStartRef.current;
                  if (!start || start.pointerId !== event.pointerId) return;
                  const width = start.startWidth
                    + (event.clientX - start.startX) * (25.4 / 96);
                  setPreviewWidth(Math.min(
                    MAX_IMAGE_WIDTH_MM,
                    Math.max(20, Math.round(width * 2) / 2),
                  ));
                }}
                onPointerUp={(event) => {
                  const start = resizeStartRef.current;
                  if (!start || start.pointerId !== event.pointerId) return;
                  const width = start.startWidth
                    + (event.clientX - start.startX) * (25.4 / 96);
                  const nextWidth = Math.min(
                    MAX_IMAGE_WIDTH_MM,
                    Math.max(20, Math.round(width * 2) / 2),
                  );
                  updateAttributes({ imageWidthMm: nextWidth });
                  resizeStartRef.current = null;
                  setPreviewWidth(null);
                }}
                onPointerCancel={() => {
                  resizeStartRef.current = null;
                  setPreviewWidth(null);
                }}
                type="button"
              />
            )}
          </>
        )}
      </div>
    </NodeViewWrapper>
  );
}

export const DocumentImage = Image.extend({
  addOptions() {
    /** Khai báo tùy chọn xác thực và quyền chỉnh sửa cho ảnh. */
    return {
      ...this.parent?.(),
      token: "",
      canEdit: false,
      onAuthenticationExpired: null,
    };
  },
  addAttributes() {
    /** Lưu mã asset và chiều rộng ảnh trong tài liệu. */
    return {
      ...this.parent?.(),
      assetId: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-image-id"),
        renderHTML: (attributes) => (attributes.assetId
          ? { "data-image-id": attributes.assetId }
          : {}),
      },
      imageWidthMm: {
        default: null,
        parseHTML: (element) => {
          const match = /^(\d+(?:\.\d+)?)mm$/i.exec(element.style.width);
          return match ? Number(match[1]) : null;
        },
        renderHTML: (attributes) => (attributes.imageWidthMm
          ? {
            style: `width: ${attributes.imageWidthMm}mm`,
            "data-image-width-mm": attributes.imageWidthMm,
          }
          : {}),
      },
    };
  },
  addNodeView() {
    /** Dùng React node view để tải và thao tác ảnh đã xác thực. */
    return ReactNodeViewRenderer(AuthenticatedImageNodeView);
  },
});

export function applyStoredTextFormatting(editor, formatting) {
  /** Áp dụng định dạng mặc định đã lưu tại vị trí soạn thảo. */
  const requestedSize = Number(formatting.fontSize);
  const fontSize = Number.isFinite(requestedSize) && requestedSize >= 8 && requestedSize <= 96
    ? requestedSize
    : 11;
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

function parseFontSize(value) {
  /** Chuẩn hóa cỡ chữ px/pt thành chuỗi giá trị theo point. */
  const match = /^(\d+(?:\.\d+)?)(px|pt)?$/i.exec(String(value || "").trim());
  if (!match) return null;
  const size = Number(match[1]) * (match[2]?.toLowerCase() === "px" ? 0.75 : 1);
  return String(size);
}

function getEffectiveFontSize(editor, node, position, fallbackSize) {
  /** Tìm cỡ chữ hiệu lực từ mark, mục danh sách, tiêu đề hoặc mặc định. */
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

  return fontSize || parseFontSize(fallbackSize) || "11";
}

export function getSelectionFontSize(editor, fallbackSize) {
  /** Trả cỡ chữ vùng chọn hoặc chuỗi rỗng nếu vùng chọn có nhiều cỡ. */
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

export function syncListItemFormatting(editor) {
  /** Đồng bộ font và cỡ chữ từ mark văn bản lên các mục danh sách. */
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
