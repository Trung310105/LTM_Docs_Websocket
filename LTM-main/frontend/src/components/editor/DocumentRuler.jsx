import { useEffect, useMemo, useRef } from "react";
import { useEditorState } from "@tiptap/react";

import {
  A4_CONTENT_WIDTH_MM,
  applyParagraphIndent,
} from "./extensions.jsx";

const RULER_CONTENT_WIDTH_MM = A4_CONTENT_WIDTH_MM;
const MIN_TEXT_WIDTH_MM = 20;

function clamp(value, minimum, maximum) {
  /** Giới hạn giá trị trong phạm vi thước hợp lệ. */
  return Math.min(Math.max(value, minimum), maximum);
}

function currentIndent(editor) {
  /** Đọc lề đoạn văn đang chứa con trỏ trong editor. */
  const type = editor.isActive("heading") ? "heading" : "paragraph";
  const indentation = editor.getAttributes(type).paragraphIndent || {};
  return {
    left: Number(indentation.left) || 0,
    firstLine: Number(indentation.firstLine) || 0,
    right: Number(indentation.right) || 0,
  };
}

function indentationAtPosition(indentation, handle, position) {
  /** Tính lề mới theo vị trí kéo của tay nắm trên thước. */
  const next = { ...indentation };
  if (handle === "left") {
    next.left = clamp(
      position,
      0,
      RULER_CONTENT_WIDTH_MM - MIN_TEXT_WIDTH_MM - next.right,
    );
  } else if (handle === "first-line") {
    const firstLinePosition = clamp(
      position,
      0,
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

function markerPosition(indentation, handle) {
  /** Chuyển lề đoạn văn thành tọa độ hiển thị trên thước. */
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

export default function DocumentRuler({ editor, canEdit }) {
  /** Hiển thị thước A4 và điều khiển thụt lề đoạn văn. */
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
    function updateIndentation(event, handle) {
      /** Ánh xạ tọa độ con trỏ thành giá trị lề theo milimét. */
      const track = trackRef.current;
      if (!track || !editor) return;
      const bounds = track.getBoundingClientRect();
      if (!track.clientWidth) return;
      const position = clamp(
        Math.round(((event.clientX - bounds.left - track.clientLeft) / track.clientWidth)
          * RULER_CONTENT_WIDTH_MM),
        0,
        RULER_CONTENT_WIDTH_MM,
      );
      applyParagraphIndent(
        editor,
        indentationAtPosition(currentIndent(editor), handle, position),
      );
    }

    function onPointerMove(event) {
      /** Cập nhật lề khi đang kéo một tay nắm thước. */
      if (dragHandleRef.current) {
        updateIndentation(event, dragHandleRef.current);
      }
    }

    function onPointerUp() {
      /** Kết thúc thao tác kéo thước. */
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

  function startDragging(handle, event) {
    /** Bắt đầu kéo tay nắm lề khi người dùng có quyền chỉnh sửa. */
    if (!canEdit) return;
    event.preventDefault();
    event.stopPropagation();
    dragHandleRef.current = handle;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveWithKeyboard(handle, event) {
    /** Cho phép dịch tay nắm lề bằng phím mũi tên. */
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
