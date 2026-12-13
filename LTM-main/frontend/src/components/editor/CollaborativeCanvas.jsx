import { useEffect, useMemo, useRef, useState } from "react";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCursor from "@tiptap/extension-collaboration-cursor";
import Color from "@tiptap/extension-color";
import FontFamily from "@tiptap/extension-font-family";
import Link from "@tiptap/extension-link";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import TextStyle from "@tiptap/extension-text-style";
import Underline from "@tiptap/extension-underline";
import { EditorContent, useEditor } from "@tiptap/react";

import { API_URL } from "../../api/client.js";
import DocumentRuler from "./DocumentRuler.jsx";
import FormattingToolbar from "./FormattingToolbar.jsx";
import {
  applyStoredTextFormatting,
  colorForUser,
  DocumentImage,
  FontSize,
  initialContentAsHtml,
  LineSpacing,
  ListItemFormatting,
  PageBreak,
  PageLayout,
  ParagraphIndent,
  renderCollaborativeCursor,
  syncListItemFormatting,
} from "./extensions.jsx";

export default function CollaborativeCanvas({
  yDoc,
  awareness,
  document,
  token,
  username,
  canEdit,
  formatting,
  onFormattingChange,
  onSaveState,
  onAuthenticationExpired,
  restoreRequest,
  onRestoreApplied,
}) {
  /** Tạo Tiptap editor cộng tác, xử lý ảnh và khôi phục nội dung. */
  const provider = useMemo(() => ({ awareness }), [awareness]);
  const user = useMemo(
    () => ({ name: username, color: colorForUser(username) }),
    [username],
  );
  const imageExtension = useMemo(
    () => DocumentImage.configure({
      token,
      canEdit,
      onAuthenticationExpired,
      inline: false,
      allowBase64: false,
    }),
    [canEdit, onAuthenticationExpired, token],
  );
  const formattingRef = useRef(formatting);
  const editorReadyRef = useRef(false);
  const imageSelectionRef = useRef(null);
  formattingRef.current = formatting;
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [imageError, setImageError] = useState("");
  const editor = useEditor({
    editable: canEdit,
    enableInputRules: [
      "blockquote",
      "bold",
      "bulletList",
      "code",
      "codeBlock",
      "heading",
      "horizontalRule",
      "italic",
      "strike",
    ],
    extensions: [
      StarterKit.configure({
        history: false,
        bulletList: { keepMarks: true, keepAttributes: true },
        orderedList: { keepMarks: true, keepAttributes: true },
      }),
      TextStyle,
      Color.configure({ types: ["textStyle"] }),
      FontFamily.configure({ types: ["textStyle"] }),
      FontSize,
      ListItemFormatting,
      LineSpacing,
      ParagraphIndent,
      PageBreak,
      Underline,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Link.configure({
        autolink: true,
        linkOnPaste: true,
        openOnClick: false,
        HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" },
      }),
      imageExtension,
      Collaboration.configure({ document: yDoc, field: "default" }),
      CollaborationCursor.configure({ provider, user, render: renderCollaborativeCursor }),
      PageLayout,
    ],
    onCreate: ({ editor: currentEditor }) => {
      if (canEdit && currentEditor.isEmpty && document.content) {
        currentEditor.commands.setContent(initialContentAsHtml(document.content));
      }
      if (canEdit) {
        applyStoredTextFormatting(currentEditor, formattingRef.current);
        syncListItemFormatting(currentEditor);
      }
    },
    onSelectionUpdate: ({ editor: currentEditor }) => {
      if (canEdit && currentEditor.state.selection.empty) {
        applyStoredTextFormatting(currentEditor, formattingRef.current);
      }
    },
    onUpdate: ({ editor: currentEditor }) => {
      if (canEdit && currentEditor.isEmpty) {
        applyStoredTextFormatting(currentEditor, formattingRef.current);
      }
      if (canEdit && editorReadyRef.current) onSaveState(currentEditor.getHTML());
    },
  }, [yDoc, awareness, canEdit, document.id, imageExtension]);

  useEffect(() => {
    if (!editor) return undefined;
    const mapImageSelection = ({ transaction }) => {
      /** Giữ bookmark vị trí chèn ảnh khi tài liệu thay đổi. */
      if (imageSelectionRef.current && transaction.docChanged) {
        imageSelectionRef.current = imageSelectionRef.current.map(transaction.mapping);
      }
    };
    editor.on("transaction", mapImageSelection);
    return () => editor.off("transaction", mapImageSelection);
  }, [editor]);

  useEffect(() => {
    if (editor) editor.setEditable(canEdit);
    editorReadyRef.current = Boolean(editor);
    return () => {
      editorReadyRef.current = false;
    };
  }, [canEdit, editor]);

  const appliedRestoreIdRef = useRef(null);
  useEffect(() => {
    if (
      !editor
      || !canEdit
      || !restoreRequest
      || restoreRequest.documentId !== document.id
      || appliedRestoreIdRef.current === restoreRequest.id
    ) {
      return;
    }

    appliedRestoreIdRef.current = restoreRequest.id;
    editor.commands.setContent(initialContentAsHtml(restoreRequest.content));
    onRestoreApplied(restoreRequest.id);
  }, [canEdit, document.id, editor, onRestoreApplied, restoreRequest]);

  async function uploadImage(file) {
    /** Tải ảnh lên máy chủ rồi chèn asset vào vị trí đã chọn. */
    if (!editor) return;
    imageSelectionRef.current = editor.state.selection.getBookmark();
    setIsUploadingImage(true);
    setImageError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await fetch(`${API_URL}/api/documents/${document.id}/images`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.detail || `Tải ảnh thất bại (${response.status})`);
      }
      const savedSelection = imageSelectionRef.current?.resolve(editor.state.doc);
      const chain = editor.chain().focus();
      if (savedSelection) {
        chain.setTextSelection({
          from: savedSelection.from,
          to: savedSelection.to,
        });
      }
      chain.setImage({
        src: "about:blank",
        alt: result.filename,
        assetId: result.id,
      }).run();
    } catch (error) {
      setImageError(error.message);
    } finally {
      imageSelectionRef.current = null;
      setIsUploadingImage(false);
    }
  }

  return (
    <>
      <FormattingToolbar
        editor={editor}
        canEdit={canEdit}
        formatting={formatting}
        onFormattingChange={onFormattingChange}
        onUploadImage={uploadImage}
        isUploadingImage={isUploadingImage}
      />
      {imageError && <p className="editor-error image-error" role="alert">{imageError}</p>}
      <DocumentRuler editor={editor} canEdit={canEdit} />
      <div className={`paper ${canEdit ? "" : "paper-read-only"}`}>
        <div aria-hidden="true" className="paper-page-layer" />
        <EditorContent editor={editor} aria-label="Nội dung tài liệu" />
        {!canEdit && editor?.isEmpty && document.content && (
          <div className="legacy-read-only-content">
            {new DOMParser().parseFromString(document.content, "text/html").body.textContent}
          </div>
        )}
      </div>
    </>
  );
}
