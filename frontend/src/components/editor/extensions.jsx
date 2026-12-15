import { useEffect, useRef, useState } from "react";
import { Extension, Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import Image from "@tiptap/extension-image";
import {
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
} from "@tiptap/pm/state";
import { Fragment } from "@tiptap/pm/model";

import { API_URL } from "../../api/client.js";

const DOCUMENT_FONT_SIZE_ATTRIBUTE = "data-idoc-font-size";
const PAGE_CONTENT_HEIGHT_PX = (297 - 2 * 25.4) * (96 / 25.4);
export const IMAGE_PLACEHOLDER_SRC =
  "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
const pageLayoutKey = new PluginKey("pageLayout");

export const FONT_FAMILIES = ["Arial", "Georgia", "Times New Roman", "Verdana", "Courier New"];

// Chức năng: Chuẩn bị hoặc chuyển đổi `renderFontSize` (render Font Size) trong ứng dụng.
function renderFontSize(value, fontFamily) {
  const numericSize = /^(\d+(?:\.\d+)?)(?:px|pt)$/i.exec(value);
  const points = numericSize
    ? `${Number(numericSize[1])}pt`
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

export const PageContainer = Node.create({
  name: "pageContainer",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,
  parseHTML() {
    return [{ tag: 'div[data-page-container="true"]' }];
  },
  renderHTML() {
    return ["div", {
      "data-page-container": "true",
      class: "page-container",
    }, 0];
  },
});

function restoreSelection(transaction, state) {
  const resolveTextblockPosition = (node, offset) => {
    let position = null;
    transaction.doc.descendants((candidate, candidatePosition) => {
      if (candidate === node) {
        position = candidatePosition + 1 + Math.min(offset, candidate.content.size);
        return false;
      }
      return true;
    });
    return position;
  };

  const anchorBlock = state.selection.$from.parent;
  const headBlock = state.selection.$to.parent;
  if (anchorBlock.isTextblock && headBlock.isTextblock) {
    const anchorPosition = resolveTextblockPosition(
      anchorBlock,
      state.selection.$from.parentOffset,
    );
    const headPosition = resolveTextblockPosition(
      headBlock,
      state.selection.$to.parentOffset,
    );
    if (anchorPosition !== null && headPosition !== null) {
      transaction.setSelection(TextSelection.create(
        transaction.doc,
        anchorPosition,
        headPosition,
      ));
      return;
    }
  }

  const mappedPosition = transaction.mapping.map(state.selection.from, -1);
  const safePosition = Math.max(
    1,
    Math.min(mappedPosition, Math.max(1, transaction.doc.content.size - 1)),
  );
  if (transaction.doc.firstChild?.firstChild) {
    transaction.setSelection(Selection.near(transaction.doc.resolve(safePosition)));
  }
}

export const PageLayout = Extension.create({
  name: "pageLayout",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: pageLayoutKey,
        view: (view) => {
          let frame = 0;

          const updatePageLayout = () => {
            frame = 0;
            const pages = [];
            const blocks = [];
            let hasPageContainers = true;
            view.state.doc.forEach((pageNode, pageOffset) => {
              if (pageNode.type.name !== "pageContainer") {
                hasPageContainers = false;
                blocks.push({ node: pageNode, element: view.nodeDOM(pageOffset) });
                return;
              }
              const pageElement = view.nodeDOM(pageOffset);
              pageNode.forEach((node, _offset, index) => {
                const element = pageElement instanceof HTMLElement
                  ? pageElement.children[index]
                  : null;
                blocks.push({ node, element });
              });
            });

            if (!hasPageContainers) {
              const pageType = view.state.schema.nodes.pageContainer;
              if (!pageType) return;
              const page = pageType.create(null, Fragment.fromArray(
                blocks.map(({ node }) => node),
              ));
              const transaction = view.state.tr.replaceWith(
                0,
                view.state.doc.content.size,
                page,
              );
              restoreSelection(transaction, view.state);
              view.dispatch(transaction);
              return;
            }

            let currentPage = [];
            let usedHeight = 0;
            for (const { node, element } of blocks) {
              const style = element instanceof HTMLElement
                ? window.getComputedStyle(element)
                : null;
              const height = element instanceof HTMLElement
                ? element.getBoundingClientRect().height
                  + (Number.parseFloat(style.marginTop) || 0)
                  + (Number.parseFloat(style.marginBottom) || 0)
                : 0;
              const startsNewPage = (node.type.name === "pageBreak" && currentPage.length > 0)
                || (currentPage.length > 0 && usedHeight + height > PAGE_CONTENT_HEIGHT_PX);
              if (startsNewPage) {
                pages.push(currentPage);
                currentPage = [];
                usedHeight = 0;
              }
              currentPage.push(node);
              usedHeight += height;
            }
            if (currentPage.length) pages.push(currentPage);
            if (!pages.length) pages.push([]);

            const currentPages = [];
            view.state.doc.forEach((pageNode) => {
              if (pageNode.type.name !== "pageContainer") {
                currentPages.push([pageNode]);
                return;
              }
              const pageNodes = [];
              pageNode.forEach((node) => pageNodes.push(node));
              currentPages.push(pageNodes);
            });
            const unchanged = currentPages.length === pages.length
              && currentPages.every((currentPageNodes, index) => (
                currentPageNodes.length === pages[index].length
                && currentPageNodes.every((node, nodeIndex) => node === pages[index][nodeIndex])
              ));
            const pageCount = pages.length;
            const paper = view.dom.closest(".paper");
            if (paper instanceof HTMLElement) {
              paper.dataset.pageCount = String(pageCount);
            }
            window.dispatchEvent(new CustomEvent("idoc:page-layout", {
              detail: { pageCount },
            }));

            if (unchanged) {
              return;
            }

            const pageType = view.state.schema.nodes.pageContainer;
            if (!pageType) return;
            const transaction = view.state.tr.replaceWith(
              0,
              view.state.doc.content.size,
              Fragment.fromArray(pages.map((page) => pageType.create(
                null,
                Fragment.fromArray(page.length ? page : [view.state.schema.nodes.paragraph.create()]),
              ))),
            );
            restoreSelection(transaction, view.state);
            view.dispatch(transaction);
          };

          const scheduleUpdate = () => {
            window.cancelAnimationFrame(frame);
            frame = window.requestAnimationFrame(updatePageLayout);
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
      image.setAttribute("src", IMAGE_PLACEHOLDER_SRC);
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
  let width = drag.directionX
    ? drag.startWidth + (pointerX - drag.startX) * drag.directionX
    : drag.startWidth;
  let height = drag.directionY
    ? drag.startHeight + (pointerY - drag.startY) * drag.directionY
    : drag.startHeight;

  const aspectRatio = drag.startWidth / Math.max(1, drag.startHeight);
  if (drag.directionX && drag.directionY) {
    const widthDelta = Math.abs(pointerX - drag.startX);
    const heightDelta = Math.abs(pointerY - drag.startY);
    if (widthDelta >= heightDelta) height = width / aspectRatio;
    else width = height * aspectRatio;
  } else if (drag.directionX) {
    height = width / aspectRatio;
  } else if (drag.directionY) {
    width = height * aspectRatio;
  }

  const scale = Math.min(
    1,
    drag.maxWidth / Math.max(1, width),
    drag.maxHeight / Math.max(1, height),
  );
  width *= scale;
  height *= scale;

  return {
    width: Math.round(Math.max(48, width)),
    height: Math.round(Math.max(48, height)),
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
              ...(imageWidth
                ? { height: "auto" }
                : imageHeight
                  ? { height: `${imageHeight}px` }
                  : {}),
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

// Chức năng: Cập nhật hoặc áp dụng `migrateLegacyFontSize` (migrate Legacy Font Size) trong ứng dụng.
export function migrateLegacyFontSize(editor) {
  const transaction = editor.state.tr;

  editor.state.doc.descendants((node, position) => {
    if (node.type.name === "listItem" && parseFontSize(node.attrs.fontSize) === "11") {
      transaction.setNodeMarkup(position, undefined, {
        ...node.attrs,
        fontSize: "14pt",
      });
      return;
    }

    if (!node.isText) return;
    const textStyle = node.marks.find((mark) => mark.type.name === "textStyle");
    if (parseFontSize(textStyle?.attrs.fontSize) !== "11") return;

    transaction.removeMark(position, position + node.nodeSize, textStyle.type);
    transaction.addMark(
      position,
      position + node.nodeSize,
      textStyle.type.create({ ...textStyle.attrs, fontSize: "14pt" }),
    );
  });

  if (transaction.docChanged) editor.view.dispatch(transaction);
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
