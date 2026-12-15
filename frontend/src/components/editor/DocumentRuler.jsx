import { useEffect, useMemo, useRef } from "react";
import { useEditorState } from "@tiptap/react";

import { applyParagraphIndent } from "./extensions.jsx";

const RULER_CONTENT_WIDTH_MM = 159.2;
const MIN_TEXT_WIDTH_MM = 20;

// Chức năng: Thực hiện `clamp` (clamp) trong ứng dụng.
function clamp(value, minimum, maximum) {
  return Math.min(Math.max(value, minimum), maximum);
}

// Chức năng: Lấy hoặc đọc `currentIndent` (current Indent) trong ứng dụng.
function currentIndent(editor) {
  const type = editor.isActive("heading") ? "heading" : "paragraph";
  const indentation = editor.getAttributes(type).paragraphIndent || {};
  return {
    left: clamp(Number(indentation.left) || 0, 0, RULER_CONTENT_WIDTH_MM),
    firstLine: Number(indentation.firstLine) || 0,
    right: clamp(Number(indentation.right) || 0, 0, RULER_CONTENT_WIDTH_MM),
  };
}

// Chức năng: Thực hiện `indentationAtPosition` (indentation At Position) trong ứng dụng.
function indentationAtPosition(indentation, handle, position) {
  const next = { ...indentation };
  if (handle === "left") {
    const leftPosition = clamp(
      position,
      0,
      RULER_CONTENT_WIDTH_MM - MIN_TEXT_WIDTH_MM - next.right,
    );
    const maximumFirstLine = RULER_CONTENT_WIDTH_MM - next.right - leftPosition;
    if (next.firstLine > maximumFirstLine) {
      next.firstLine = maximumFirstLine;
    }
    next.left = clamp(
      leftPosition,
      0,
      RULER_CONTENT_WIDTH_MM,
    );
  } else if (handle === "first-line") {
    const firstLinePosition = clamp(
      position,
      next.left - RULER_CONTENT_WIDTH_MM,
      RULER_CONTENT_WIDTH_MM - next.right,
    );
    next.firstLine = firstLinePosition - next.left;
  } else {
    const rightPosition = clamp(
      position,
      next.left + MIN_TEXT_WIDTH_MM,
      RULER_CONTENT_WIDTH_MM,
    );
    next.right = RULER_CONTENT_WIDTH_MM - rightPosition;
  }
  return next;
}

// Chức năng: Thực hiện `markerPosition` (marker Position) trong ứng dụng.
function markerPosition(indentation, handle) {
  if (handle === "left") return indentation.left;
  if (handle === "first-line") {
    return clamp(
      indentation.left + indentation.firstLine,
      0,
      RULER_CONTENT_WIDTH_MM - indentation.right,
    );
  }
  return RULER_CONTENT_WIDTH_MM - indentation.right;
}

// Chức năng: Áp dụng vị trí con trỏ thước tại tọa độ chuột hiện tại.
function applyIndentationAtPointer(editor, track, handle, event) {
  if (!track || !editor) return;
  const bounds = track.getBoundingClientRect();
  if (!bounds.width) return;
  const position = clamp(
    Math.round(((event.clientX - bounds.left) / bounds.width)
      * RULER_CONTENT_WIDTH_MM),
    0,
    RULER_CONTENT_WIDTH_MM,
  );
  applyParagraphIndent(
    editor,
    indentationAtPosition(currentIndent(editor), handle, position),
  );
}

// Chức năng: Chuẩn bị hoặc chuyển đổi `DocumentRuler` (Document Ruler) trong ứng dụng.
export default function DocumentRuler({ editor, canEdit }) {
  const trackRef = useRef(null);
  const dragHandleRef = useRef(null);
  const indentationValue = useEditorState({
    editor,
    selector: ({ editor: currentEditor }) => {
      if (!currentEditor) return "0|0|0";
      const { left, firstLine, right } = currentIndent(currentEditor);
      return `${left}|${firstLine}|${right}`;
    },
  });
  const indentation = useMemo(() => {
    const [left, firstLine, right] = (indentationValue || "0|0|0")
      .split("|")
      .map(Number);
    return { left, firstLine, right };
  }, [indentationValue]);

  useEffect(() => {
    // Chức năng: Cập nhật hoặc áp dụng `updateIndentation` (update Indentation) trong ứng dụng.
    function updateIndentation(event, handle) {
      applyIndentationAtPointer(editor, trackRef.current, handle, event);
    }

    // Chức năng: Thực hiện `onPointerMove` (on Pointer Move) trong ứng dụng.
    function onPointerMove(event) {
      if (dragHandleRef.current) {
        updateIndentation(event, dragHandleRef.current);
      }
    }

    // Chức năng: Thực hiện `onPointerUp` (on Pointer Up) trong ứng dụng.
    function onPointerUp() {
      dragHandleRef.current = null;
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [editor]);

  // Chức năng: Tạo hoặc thiết lập `startDragging` (start Dragging) trong ứng dụng.
  function startDragging(handle, event) {
    if (!canEdit) return;
    event.preventDefault();
    event.stopPropagation();
    dragHandleRef.current = handle;
    applyIndentationAtPointer(editor, trackRef.current, handle, event);
    if (event.currentTarget.setPointerCapture) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  }

  // Chức năng: Cập nhật hoặc áp dụng `moveWithKeyboard` (move With Keyboard) trong ứng dụng.
  function moveWithKeyboard(handle, event) {
    if (!canEdit || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const position = markerPosition(indentation, handle) + direction;
    applyParagraphIndent(
      editor,
      indentationAtPosition(indentation, handle, position),
    );
  }

  const handles = [
    {
      name: "first-line",
      label: "Thụt lề dòng đầu",
      className: "ruler-first-line",
    },
    {
      name: "left",
      label: "Lề trái đoạn văn",
      className: "ruler-left-indent",
    },
    {
      name: "right",
      label: "Lề phải đoạn văn",
      className: "ruler-right-indent",
    },
  ];

  return (
    <div className="document-ruler" role="group" aria-label="Thước căn chỉnh">
      <div className="document-ruler-track" ref={trackRef}>
        <div className="document-ruler-ticks" aria-hidden="true">
          {Array.from({ length: 33 }, (_, index) => {
            const millimeters = index * 5;
            const position = Math.min(millimeters, RULER_CONTENT_WIDTH_MM);
            const isMajor = millimeters % 10 === 0;
            return (
              <span
                className={`document-ruler-tick ${isMajor ? "major" : "minor"}`}
                key={millimeters}
                style={{ left: `${(position / RULER_CONTENT_WIDTH_MM) * 100}%` }}
              >
                {isMajor && millimeters > 0 && <span>{millimeters / 10}</span>}
              </span>
            );
          })}
        </div>
        {handles.map((handle) => {
          const value = markerPosition(indentation, handle.name);
          return (
            <button
              aria-label={handle.label}
              aria-valuemax={RULER_CONTENT_WIDTH_MM}
              aria-valuemin="0"
              aria-valuenow={Math.round(value)}
              className={`document-ruler-handle ${handle.className}`}
              disabled={!canEdit}
              key={handle.name}
              onKeyDown={(event) => moveWithKeyboard(handle.name, event)}
              onPointerDown={(event) => startDragging(handle.name, event)}
              role="slider"
              style={{ left: `${(value / RULER_CONTENT_WIDTH_MM) * 100}%` }}
              title={`${handle.label}: ${Math.round(value)} mm`}
              type="button"
            />
          );
        })}
      </div>
    </div>
  );
}
